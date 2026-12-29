// A gallery room you can look around in. Loaded only when a visitor chooses "Enter the room",
// so the normal pages never download Three.js. The room is drawn on demand: the screen is only
// redrawn when the view changes, not sixty times a second, to keep phones cool.
import * as THREE from 'three';

export interface RoomExhibit {
  title: string;
  summary: string;
  url: string;
  accession: string;
  image?: string;
  alt?: string;
  paragraphs: string[]; // the full exhibit text, as plain paragraphs, shown when a visitor expands it
}
export interface RoomLink { title: string; url: string }
export interface RoomConfig {
  title: string;
  fill: string; // the room's colour, used for the doorways
  exhibits: RoomExhibit[];
  prev?: RoomLink;
  next?: RoomLink;
}
interface Info {
  url: string;
  title: string;
  summary?: string;
  accession?: string;
  paragraphs?: string[]; // present only for exhibits: clicking one expands its text
  kind: 'exhibit' | 'door' | 'map';
}

const R = 5; // half the width and depth of the room, in metres
const H = 4; // ceiling height
const EYE = 1.6; // eye height
const FW = 1.7; // picture box
const FH = 1.3;
const LABEL_W = 1.7; // the text label under each picture
const LABEL_H = 0.58;
const PLASTER = '#f4eee0';

interface Wall { origin: THREE.Vector3; along: THREE.Vector3; normal: THREE.Vector3 }
// North, east, south, west. "along" runs left to right as you face the wall from inside the room.
const WALLS: Wall[] = [
  { origin: new THREE.Vector3(0, 0, -R), along: new THREE.Vector3(1, 0, 0), normal: new THREE.Vector3(0, 0, 1) },
  { origin: new THREE.Vector3(R, 0, 0), along: new THREE.Vector3(0, 0, 1), normal: new THREE.Vector3(-1, 0, 0) },
  { origin: new THREE.Vector3(0, 0, R), along: new THREE.Vector3(-1, 0, 0), normal: new THREE.Vector3(0, 0, -1) },
  { origin: new THREE.Vector3(-R, 0, 0), along: new THREE.Vector3(0, 0, -1), normal: new THREE.Vector3(1, 0, 0) },
];

// Where the pictures go along a wall, in metres from the wall's centre.
// The south wall keeps the middle clear for the two doorways.
function slots(count: number, wall: number): number[] {
  if (count === 0) return [];
  // Spread pictures evenly across the middle of the wall, clear of the corners.
  const spread = (n: number, span: number) =>
    (n === 1 ? [0] : Array.from({ length: n }, (_, i) => -span + (2 * span * i) / (n - 1)));
  if (wall === 2) {
    // The south wall keeps clear around the two doorways at x = ±1.5.
    return count <= 2 ? spread(count, 3.2) : [-3.5, 0, 3.5].slice(0, count);
  }
  return spread(count, count <= 2 ? 1.8 : count === 3 ? 2.8 : 3.4);
}

function canvasTexture(w: number, h: number, draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d')!, w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

// Splits text into lines that fit a width.
function wrap(ctx: CanvasRenderingContext2D, text: string, maxW: number): string[] {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let line = '';
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (ctx.measureText(next).width > maxW && line) { lines.push(line); line = word; } else { line = next; }
  }
  if (line) lines.push(line);
  return lines;
}

// The picture for an exhibit that has no image yet: a cream card with its number and title.
function placeholderTexture(e: RoomExhibit): THREE.CanvasTexture {
  return canvasTexture(512, 384, (ctx, w, h) => {
    ctx.fillStyle = '#f7f3e6';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#5c6450';
    ctx.font = '26px "Courier Prime", "Courier New", monospace';
    ctx.textAlign = 'center';
    ctx.fillText(e.accession, w / 2, 90);
    ctx.fillStyle = '#33462b';
    ctx.font = '700 46px Alegreya, Georgia, serif';
    wrap(ctx, e.title, w - 120).slice(0, 4).forEach((l, i) => ctx.fillText(l, w / 2, 170 + i * 54));
  });
}

// The wall label under a picture: number, title and the start of the summary.
function labelTexture(e: RoomExhibit): THREE.CanvasTexture {
  return canvasTexture(768, 260, (ctx, w) => {
    ctx.fillStyle = '#f4efdf';
    ctx.fillRect(0, 0, w, 260);
    ctx.strokeStyle = '#8e5f17';
    ctx.lineWidth = 5;
    ctx.strokeRect(10, 10, w - 20, 240);
    ctx.textAlign = 'center';
    ctx.fillStyle = '#5c6450';
    ctx.font = '26px "Courier Prime", "Courier New", monospace';
    ctx.fillText(e.accession, w / 2, 48);
    ctx.fillStyle = '#252b20';
    let size = 42;
    ctx.font = `700 ${size}px Alegreya, Georgia, serif`;
    while (ctx.measureText(e.title).width > w - 80 && size > 22) {
      size -= 2;
      ctx.font = `700 ${size}px Alegreya, Georgia, serif`;
    }
    ctx.fillText(e.title, w / 2, 102);
    ctx.font = '26px "Alegreya Sans", system-ui, sans-serif';
    ctx.fillStyle = '#4b5444';
    const lines = wrap(ctx, e.summary, w - 120);
    lines.slice(0, 3).forEach((l, i) => {
      const last = i === 2 && lines.length > 3;
      ctx.fillText(last ? `${l.replace(/[.,;:]?$/, '')}…` : l, w / 2, 150 + i * 34);
    });
  });
}

// A doorway: a panel in the room's colour with a label and the name of the room beyond.
function doorTexture(label: string, title: string, fill: string): THREE.CanvasTexture {
  return canvasTexture(256, 448, (ctx, w, h) => {
    ctx.fillStyle = fill;
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#f4efdf';
    ctx.lineWidth = 6;
    ctx.strokeRect(14, 14, w - 28, h - 28);
    ctx.fillStyle = '#f4efdf';
    ctx.textAlign = 'center';
    ctx.font = '24px "Alegreya", Georgia, serif';
    ctx.fillText(label, w / 2, 110);
    ctx.font = '700 26px Alegreya, Georgia, serif';
    wrap(ctx, title, w - 60).slice(0, 4).forEach((l, i) => ctx.fillText(l, w / 2, 170 + i * 36));
  });
}

function mapTexture(title: string): THREE.CanvasTexture {
  return canvasTexture(640, 400, (ctx, w, h) => {
    ctx.fillStyle = '#f7f3e6';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#33462b';
    ctx.font = '700 36px Alegreya, Georgia, serif';
    ctx.textAlign = 'center';
    ctx.fillText('Floor plan', w / 2, 52);
    // A small plan of the floor: nine rooms in a grid, with this room picked out.
    const cell = 80, x0 = w / 2 - 1.5 * cell, y0 = 90;
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 3; c++) {
        const here = r === 1 && c === 1;
        ctx.fillStyle = here ? '#8e5f17' : '#d2d8bf';
        ctx.fillRect(x0 + c * cell + 6, y0 + r * cell + 6, cell - 12, cell - 12);
      }
    }
    ctx.fillStyle = '#f7f3e6';
    ctx.font = '22px "Courier Prime", "Courier New", monospace';
    ctx.fillText('You are here', w / 2, y0 + 1.5 * cell + 8);
    ctx.fillStyle = '#5c6450';
    ctx.font = '20px "Alegreya Sans", system-ui, sans-serif';
    ctx.fillText(title, w / 2, h - 18);
  });
}

// A classic gold frame: a flat ring with bevelled edges, cut to hold the picture.
function goldFrameGeometry(): THREE.ExtrudeGeometry {
  const ow = FW + 0.34, oh = FH + 0.34;
  const shape = new THREE.Shape();
  shape.moveTo(-ow / 2, -oh / 2);
  shape.lineTo(ow / 2, -oh / 2);
  shape.lineTo(ow / 2, oh / 2);
  shape.lineTo(-ow / 2, oh / 2);
  shape.closePath();
  const hole = new THREE.Path();
  hole.moveTo(-FW / 2, -FH / 2);
  hole.lineTo(-FW / 2, FH / 2);
  hole.lineTo(FW / 2, FH / 2);
  hole.lineTo(FW / 2, -FH / 2);
  hole.closePath();
  shape.holes.push(hole);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.07, bevelEnabled: true, bevelThickness: 0.03, bevelSize: 0.03, bevelSegments: 2, curveSegments: 1,
  });
  geo.translate(0, 0, -0.035);
  return geo;
}

// A rounded figure: a lathed coat for the body, capsule limbs and a domed head.
// The origin is on the floor for a standing figure, and at seat height for a seated one.
interface FigureOpts { shirt: string; skin?: string; hair?: string; seated: boolean; uniform?: boolean }
function figure(o: FigureOpts): THREE.Group {
  const g = new THREE.Group();
  const cloth = new THREE.MeshStandardMaterial({ color: o.shirt, roughness: 0.85 });
  const skin = new THREE.MeshStandardMaterial({ color: o.skin ?? '#c99a74', roughness: 0.7 });
  const hairMat = new THREE.MeshStandardMaterial({ color: o.hair ?? '#3b2a20', roughness: 0.9 });
  const coat = new THREE.LatheGeometry([
    new THREE.Vector2(0, 0), new THREE.Vector2(0.16, 0), new THREE.Vector2(0.19, 0.12),
    new THREE.Vector2(0.2, 0.4), new THREE.Vector2(0.19, 0.62), new THREE.Vector2(0.22, 0.74),
    new THREE.Vector2(0.17, 0.8), new THREE.Vector2(0, 0.8),
  ], 28);
  const base = o.seated ? 0.49 : 0.8;
  const torso = new THREE.Mesh(coat, cloth);
  torso.position.y = o.seated ? 0.49 : 0;
  torso.position.y = o.seated ? 0.49 : 0.0;
  // Standing: legs reach the floor, so the torso begins at 0.8.
  if (!o.seated) torso.position.y = 0.8;
  torso.scale.set(1.2, 1, 1.15);
  g.add(torso);
  if (o.seated) {
    for (const x of [-0.1, 0.1]) {
      const thigh = new THREE.Mesh(new THREE.CapsuleGeometry(0.1, 0.3, 6, 12), cloth);
      thigh.rotation.x = Math.PI / 2;
      thigh.position.set(x, 0.55, 0.2);
      const shin = new THREE.Mesh(new THREE.CapsuleGeometry(0.09, 0.36, 6, 12), cloth);
      shin.position.set(x, 0.3, 0.42);
      g.add(thigh, shin);
    }
  } else {
    for (const x of [-0.1, 0.1]) {
      const leg = new THREE.Mesh(new THREE.CapsuleGeometry(0.1, 0.6, 6, 12), cloth);
      leg.position.set(x, 0.43, 0);
      g.add(leg);
    }
  }
  const armY = base + 0.36;
  for (const x of [-0.27, 0.27]) {
    const arm = new THREE.Mesh(new THREE.CapsuleGeometry(0.075, 0.42, 6, 10), cloth);
    if (o.seated) {
      arm.position.set(x, 0.92, 0.2);
    } else {
      arm.position.set(x, armY - 0.05, 0);
    }
    g.add(arm);
  }
  const headY = base + 0.8 + 0.14;
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.15, 24, 16), skin);
  head.position.set(0, headY, 0.01);
  const hair = new THREE.Mesh(new THREE.SphereGeometry(0.155, 24, 12, 0, Math.PI * 2, 0, Math.PI * 0.5), hairMat);
  hair.position.set(0, headY + 0.01, 0.01);
  g.add(head, hair);
  g.traverse((o) => { if (o instanceof THREE.Mesh) { o.castShadow = true; o.receiveShadow = true; } });
  return g;
}

// A guard: the same figure in a green uniform with a cap and brass badge, on a dark wooden chair.
function guard(): THREE.Group {
  const g = new THREE.Group();
  const wood = new THREE.MeshStandardMaterial({ color: '#4a3324', roughness: 0.8 });
  const brass = new THREE.MeshStandardMaterial({ color: '#c9a24a', metalness: 0.6, roughness: 0.35 });
  const uniform = new THREE.MeshStandardMaterial({ color: '#1f3a2e', roughness: 0.9 });
  const chairSeat = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.07, 0.5), wood);
  chairSeat.position.set(0, 0.45, 0);
  const chairBack = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, 0.06), wood);
  chairBack.position.set(0, 0.73, -0.24);
  const chairLegs = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.42, 0.42), wood);
  chairLegs.position.set(0, 0.21, 0);
  const fig = figure({ shirt: '#1f3a2e', seated: true });
  fig.position.set(0, 0.04, 0);
  // The cap sits on top of the head, with a peak towards the front.
  const headY = 0.49 + 0.8 + 0.14 + 0.04;
  const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.15, 0.08, 20), uniform);
  cap.position.set(0, headY + 0.17, 0.01);
  const peak = new THREE.Mesh(new THREE.CapsuleGeometry(0.03, 0.14, 4, 8), uniform);
  peak.rotation.x = Math.PI / 2;
  peak.position.set(0, headY + 0.13, 0.16);
  const badge = new THREE.Mesh(new THREE.CircleGeometry(0.03, 12), brass);
  badge.position.set(-0.1, 0.93 + 0.04, 0.2);
  g.add(chairSeat, chairBack, chairLegs, fig, cap, peak, badge);
  g.traverse((o) => { if (o instanceof THREE.Mesh) { o.castShadow = true; o.receiveShadow = true; } });
  return g;
}

export function mountRoom(host: HTMLElement, cfg: RoomConfig): () => void {
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  const canvas = renderer.domElement;
  canvas.setAttribute('aria-hidden', 'true');
  canvas.style.cssText = 'display:block;width:100%;height:100%;touch-action:pan-y;cursor:grab';
  host.appendChild(canvas);

  const popup = document.createElement('div');
  popup.className = 'walk-pop';
  popup.hidden = true;
  host.appendChild(popup);

  // The expanded text for an exhibit: opens over the room, closes with its button or Escape.
  const panel = document.createElement('div');
  panel.className = 'walk-panel';
  panel.hidden = true;
  host.appendChild(panel);
  const closePanel = () => {
    if (panel.hidden) return;
    panel.hidden = true;
    host.focus({ preventScroll: true });
  };
  const openPanel = (info: Info) => {
    panel.replaceChildren();
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'walk-panel-close';
    close.textContent = 'Close';
    close.addEventListener('click', closePanel);
    const acc = document.createElement('p');
    acc.className = 'walk-panel-acc';
    acc.textContent = info.accession ?? '';
    const head = document.createElement('h3');
    head.textContent = info.title;
    panel.append(close, acc, head);
    for (const text of info.paragraphs ?? []) {
      const p = document.createElement('p');
      p.textContent = text;
      panel.appendChild(p);
    }
    const link = document.createElement('a');
    link.href = info.url;
    link.className = 'walk-panel-link';
    link.textContent = 'Open the exhibit page →';
    panel.appendChild(link);
    panel.hidden = false;
    close.focus();
  };

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(PLASTER);
  scene.fog = new THREE.Fog(PLASTER, 12, 22);
  const camera = new THREE.PerspectiveCamera(68, 1, 0.05, 60);
  camera.position.set(0, EYE, 3.4);
  let yaw = 0;
  let pitch = 0;

  // Redraw on demand only.
  let queued = false;
  const requestRender = () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; renderer.render(scene, camera); });
  };
  const applyCamera = () => { camera.rotation.set(pitch, yaw, 0, 'YXZ'); requestRender(); };

  // Light: warm ceiling lamps and a soft overall wash.
  scene.add(new THREE.HemisphereLight('#fffaf0', '#b8a58a', 1.8));
  // A soft window-like light from high above, giving gentle shadows under the seating and figures.
  const sun = new THREE.DirectionalLight('#ffe9c4', 1.0);
  sun.position.set(-3, 6, 3);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  sun.shadow.camera.left = -7;
  sun.shadow.camera.right = 7;
  sun.shadow.camera.top = 7;
  sun.shadow.camera.bottom = -7;
  sun.shadow.camera.near = 0.5;
  sun.shadow.camera.far = 20;
  sun.shadow.radius = 5;
  sun.shadow.bias = -0.0006;
  scene.add(sun);
  const fixtureMat = new THREE.MeshStandardMaterial({ color: '#b8995a', metalness: 0.5, roughness: 0.4 });
  const bulbMat = new THREE.MeshBasicMaterial({ color: '#fff3d6' });
  for (const [x, z] of [[-2.5, -2.5], [2.5, -2.5], [-2.5, 2.5], [2.5, 2.5]]) {
    const lamp = new THREE.PointLight('#ffe7bd', 3.0, 12, 1.6);
    lamp.position.set(x, H - 0.5, z);
    scene.add(lamp);
    // A brass drop from the ceiling with a visible bulb, so the lamps look like fittings.
    const drop = new THREE.Mesh(new THREE.CylinderGeometry(0.01, 0.01, 0.4, 6), fixtureMat);
    drop.position.set(x, H - 0.2, z);
    const shade = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.08, 0.14, 16, 1, true), fixtureMat);
    shade.position.set(x, H - 0.45, z);
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.07, 12, 8), bulbMat);
    bulb.position.set(x, H - 0.52, z);
    scene.add(drop, shade, bulb);
  }

  // The room itself: floor, ceiling and four plastered walls.
  const woodTex = canvasTexture(256, 256, (ctx, w, h) => {
    const tones = ['#d9b084', '#cda277', '#e0b78b', '#c99c6e'];
    const plank = 32;
    for (let x = 0; x < w; x += plank) {
      ctx.fillStyle = tones[(x / plank) % tones.length];
      ctx.fillRect(x, 0, plank, h);
      for (let g = 0; g < 14; g++) {
        ctx.strokeStyle = `rgba(90,58,30,${0.08 + Math.random() * 0.12})`;
        ctx.lineWidth = 0.6 + Math.random();
        ctx.beginPath();
        const gx = x + 3 + Math.random() * (plank - 6);
        ctx.moveTo(gx, 0);
        for (let y = 0; y <= h; y += 16) ctx.lineTo(gx + Math.sin(y / 23 + g) * 1.5, y);
        ctx.stroke();
      }
      ctx.fillStyle = 'rgba(60,40,20,0.35)';
      ctx.fillRect(x, 0, 2, h);
    }
    for (let i = 0; i < 40; i++) {
      ctx.fillStyle = 'rgba(255,240,210,0.05)';
      ctx.beginPath();
      ctx.ellipse(Math.random() * w, Math.random() * h, 20 + Math.random() * 30, 6 + Math.random() * 10, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  });
  woodTex.wrapS = woodTex.wrapT = THREE.RepeatWrapping;
  woodTex.repeat.set(4, 4);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(2 * R, 2 * R), new THREE.MeshStandardMaterial({ map: woodTex, roughness: 0.7 }));
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);
  const ceiling = new THREE.Mesh(new THREE.PlaneGeometry(2 * R, 2 * R), new THREE.MeshStandardMaterial({ color: '#f6f1e4', roughness: 1 }));
  ceiling.rotation.x = Math.PI / 2;
  ceiling.position.y = H;
  scene.add(ceiling);

  const plasterTex = canvasTexture(256, 256, (ctx, w, h) => {
    ctx.fillStyle = PLASTER;
    ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 70; i++) {
      const x = Math.random() * w, y = Math.random() * h, r = 20 + Math.random() * 50;
      const grd = ctx.createRadialGradient(x, y, 0, x, y, r);
      const tint = Math.random() < 0.5 ? '255,250,235' : '150,130,100';
      grd.addColorStop(0, `rgba(${tint},0.09)`);
      grd.addColorStop(1, `rgba(${tint},0)`);
      ctx.fillStyle = grd;
      ctx.fillRect(x - r, y - r, r * 2, r * 2);
    }
    for (let i = 0; i < 700; i++) {
      ctx.fillStyle = Math.random() < 0.5 ? 'rgba(255,255,255,0.1)' : 'rgba(90,80,60,0.04)';
      ctx.fillRect(Math.random() * w, Math.random() * h, 1.5, 1.5);
    }
  });
  plasterTex.wrapS = plasterTex.wrapT = THREE.RepeatWrapping;
  plasterTex.repeat.set(3, 1);
  const wallMat = new THREE.MeshStandardMaterial({ map: plasterTex, roughness: 0.95 });
  // Skirting boards along the foot of each wall, and a dark cornice line where wall meets ceiling.
  const skirtMat = new THREE.MeshStandardMaterial({ color: '#5a4030', roughness: 0.7 });
  const corniceMat = new THREE.MeshStandardMaterial({ color: '#f1ead8', roughness: 0.9 });
  for (const w of WALLS) {
    const wall = new THREE.Mesh(new THREE.PlaneGeometry(2 * R, H), wallMat);
    wall.position.set(w.origin.x, H / 2, w.origin.z);
    wall.lookAt(wall.position.clone().add(w.normal));
    wall.receiveShadow = true;
    scene.add(wall);

    const quarterTurn = w.normal.x !== 0 ? Math.PI / 2 : 0;
    const skirt = new THREE.Mesh(new THREE.BoxGeometry(2 * R, 0.14, 0.03), skirtMat);
    skirt.position.set(w.origin.x + w.normal.x * 0.015, 0.07, w.origin.z + w.normal.z * 0.015);
    skirt.rotation.y = quarterTurn;
    const cornice = new THREE.Mesh(new THREE.BoxGeometry(2 * R, 0.12, 0.06), corniceMat);
    cornice.position.set(w.origin.x + w.normal.x * 0.03, H - 0.06, w.origin.z + w.normal.z * 0.03);
    cornice.rotation.y = quarterTurn;
    scene.add(skirt, cornice);
  }

  // Everything a visitor can click or hover: pictures, labels, doorways and the floor plan.
  const clickable = new THREE.Group();
  scene.add(clickable);
  const goldGeo = goldFrameGeometry();
  const goldMat = new THREE.MeshStandardMaterial({ color: '#d4af5a', metalness: 0.45, roughness: 0.4 });
  const backingMat = new THREE.MeshStandardMaterial({ color: '#2a2118', roughness: 1 });

  // Put an object on a wall, a little out from it, facing into the room.
  const hang = (obj: THREE.Object3D, wi: number, s: number, y: number, lift: number) => {
    const w = WALLS[wi];
    const p = w.origin.clone().addScaledVector(w.along, s);
    p.y = y;
    p.addScaledVector(w.normal, lift);
    obj.position.copy(p);
    obj.lookAt(p.clone().add(w.normal));
  };

  const fit = (mesh: THREE.Mesh, t: THREE.Texture) => {
    const img = t.image as HTMLImageElement;
    const a = img.width / img.height;
    const box = FW / FH;
    // Fit the whole picture inside the frame, as a gallery would, without cropping it.
    if (a > box) mesh.scale.set(1, box / a, 1);
    else mesh.scale.set(a / box, 1, 1);
  };

  const makeExhibit = (e: RoomExhibit): THREE.Group => {
    const g = new THREE.Group();
    const info: Info = { url: e.url, title: e.title, summary: e.summary, accession: e.accession, paragraphs: e.paragraphs, kind: 'exhibit' };
    g.userData = info;

    const frame = new THREE.Mesh(goldGeo, goldMat);
    const backing = new THREE.Mesh(new THREE.PlaneGeometry(FW, FH), backingMat);
    backing.position.z = -0.012;
    const picMat = new THREE.MeshStandardMaterial({ map: placeholderTexture(e), roughness: 0.85 });
    const pic = new THREE.Mesh(new THREE.PlaneGeometry(FW, FH), picMat);
    pic.position.z = 0.002;
    const label = new THREE.Mesh(
      new THREE.PlaneGeometry(LABEL_W, LABEL_H),
      new THREE.MeshStandardMaterial({ map: labelTexture(e), roughness: 0.6 }),
    );
    label.position.set(0, -FH / 2 - 0.49, 0.01);
    frame.userData = backing.userData = pic.userData = label.userData = info;
    g.add(frame, backing, pic, label);

    if (e.image) {
      new THREE.TextureLoader().load(e.image, (t) => {
        t.colorSpace = THREE.SRGBColorSpace;
        picMat.map = t;
        picMat.needsUpdate = true;
        fit(pic, t);
        requestRender();
      });
    }
    return g;
  };

  // Exhibits go round the four walls in turn, so each wall gets an even share.
  cfg.exhibits.forEach((e, i) => {
    const wi = i % 4;
    const onThisWall = cfg.exhibits.map((_, j) => j).filter((j) => j % 4 === wi);
    const s = slots(onThisWall.length, wi)[onThisWall.indexOf(i)];
    const g = makeExhibit(e);
    hang(g, wi, s, EYE + 0.15, 0.04);
    clickable.add(g);
  });

  // Doorways on the south wall, either side of the middle. Each always appears: with no room
  // beyond, it leads back to the galleries list instead.
  const doorway = (link: RoomLink | undefined, label: string, fallbackTitle: string, s: number) => {
    const target = link ?? { title: fallbackTitle, url: '/galleries/' };
    const info: Info = { url: target.url, title: target.title, kind: 'door' };
    const mat = new THREE.MeshStandardMaterial({ map: doorTexture(label, target.title, cfg.fill), roughness: 0.7 });
    const door = new THREE.Mesh(new THREE.PlaneGeometry(1.2, 2.2), mat);
    door.userData = info;
    hang(door, 2, s, 1.2, 0.03);
    clickable.add(door);
  };
  doorway(cfg.prev, '← Previous room', 'Back to the galleries', -1.5);
  doorway(cfg.next, 'Next room →', 'Coming soon', 1.5);

  // A rug under the central seating, with a border and a simple repeat pattern.
  const rugTex = canvasTexture(512, 320, (ctx, w, h) => {
    ctx.fillStyle = '#7a2e2e';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#d9b26a';
    ctx.lineWidth = 14;
    ctx.strokeRect(24, 24, w - 48, h - 48);
    ctx.strokeStyle = '#2f5b4a';
    ctx.lineWidth = 6;
    ctx.strokeRect(60, 60, w - 120, h - 120);
    ctx.fillStyle = '#d9b26a';
    for (let x = 110; x < w - 80; x += 70) {
      ctx.beginPath();
      ctx.moveTo(x, h / 2 - 22);
      ctx.lineTo(x + 22, h / 2);
      ctx.lineTo(x, h / 2 + 22);
      ctx.lineTo(x - 22, h / 2);
      ctx.closePath();
      ctx.fill();
    }
  });
  const rug = new THREE.Mesh(new THREE.PlaneGeometry(3.6, 2.3), new THREE.MeshStandardMaterial({ map: rugTex, roughness: 1 }));
  rug.rotation.x = -Math.PI / 2;
  rug.position.set(0, 0.012, 0.3);
  rug.receiveShadow = true;
  scene.add(rug);

  // Seating in the middle of the room, and visitors looking at the exhibits.
  // A cushioned bench: a timber frame on turned legs, a teal cushion and brass tufting.
  const bench = new THREE.Group();
  const timber = new THREE.MeshStandardMaterial({ color: '#7b5636', roughness: 0.7 });
  const cushionMat = new THREE.MeshStandardMaterial({ color: '#4f7a6c', roughness: 0.95 });
  const brass = new THREE.MeshStandardMaterial({ color: '#d4af5a', metalness: 0.4, roughness: 0.4 });
  const legProfile = [
    new THREE.Vector2(0, 0), new THREE.Vector2(0.05, 0), new THREE.Vector2(0.03, 0.1),
    new THREE.Vector2(0.06, 0.2), new THREE.Vector2(0.04, 0.3), new THREE.Vector2(0.05, 0.36), new THREE.Vector2(0, 0.36),
  ];
  const frame = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.1, 0.5), timber);
  frame.position.y = 0.31;
  bench.add(frame);
  for (const x of [-0.9, 0.9]) {
    for (const z of [-0.18, 0.18]) {
      const leg = new THREE.Mesh(new THREE.LatheGeometry(legProfile, 14), timber);
      leg.position.set(x, 0, z);
      bench.add(leg);
    }
  }
  const cushion = new THREE.Mesh(new THREE.CapsuleGeometry(0.09, 1.7, 8, 20), cushionMat);
  cushion.rotation.z = Math.PI / 2;
  cushion.scale.set(1, 1, 2.5);
  cushion.position.y = 0.4;
  bench.add(cushion);
  for (const x of [-0.6, 0, 0.6]) {
    const tuft = new THREE.Mesh(new THREE.SphereGeometry(0.02, 10, 8), brass);
    tuft.position.set(x, 0.49, 0);
    bench.add(tuft);
  }
  bench.position.set(0, 0, 0.6);
  bench.traverse((o) => { if (o instanceof THREE.Mesh) { o.castShadow = true; o.receiveShadow = true; } });
  scene.add(bench);
  const seated = figure({ shirt: '#3d6a8c', seated: true, hair: '#6b4a2e' });
  seated.position.set(-0.5, 0, 0.6);
  seated.rotation.y = Math.PI;
  scene.add(seated);
  const standing = figure({ shirt: '#8a3b5c', seated: false, hair: '#2a1d17' });
  standing.position.set(-1.8, 0, -1.2);
  scene.add(standing);
  const visitor = figure({ shirt: '#b5832e', seated: false, hair: '#c9a46a', skin: '#e0b48f' });
  visitor.position.set(1.7, 0, -2.4);
  visitor.rotation.y = Math.PI * 0.9;
  scene.add(visitor);

  // A guard on a chair just inside each doorway on the south wall, facing into the room.
  for (const x of [-1.5, 1.5]) {
    const g = guard();
    g.position.set(x, 0, R - 0.9);
    g.rotation.y = Math.PI;
    scene.add(g);
  }

  // Potted plants on open floor, clear of the wall exhibits.
  const plant = new THREE.Group();
  const pot = new THREE.Mesh(
    new THREE.LatheGeometry([
      new THREE.Vector2(0, 0), new THREE.Vector2(0.15, 0), new THREE.Vector2(0.18, 0.08),
      new THREE.Vector2(0.22, 0.3), new THREE.Vector2(0.24, 0.42), new THREE.Vector2(0.26, 0.47),
      new THREE.Vector2(0.22, 0.47), new THREE.Vector2(0, 0.47),
    ], 24),
    new THREE.MeshStandardMaterial({ color: '#a4603c', roughness: 0.95 }),
  );
  pot.position.y = 0;
  const leafMat = new THREE.MeshStandardMaterial({
    map: canvasTexture(128, 128, (ctx, w, h) => {
      ctx.fillStyle = '#4d7a43';
      ctx.fillRect(0, 0, w, h);
      for (let i = 0; i < 500; i++) {
        ctx.fillStyle = Math.random() < 0.5 ? 'rgba(120,170,90,0.35)' : 'rgba(30,60,30,0.3)';
        ctx.beginPath();
        ctx.arc(Math.random() * w, Math.random() * h, 1 + Math.random() * 3, 0, Math.PI * 2);
        ctx.fill();
      }
    }),
    roughness: 0.95,
  });
  for (const [dx, dy, dz, r] of [[0, 0.95, 0, 0.42], [-0.22, 0.75, 0.1, 0.28], [0.25, 0.8, -0.12, 0.3], [0.05, 1.3, 0.05, 0.26], [-0.3, 1.0, -0.1, 0.24], [0.3, 1.1, 0.12, 0.24], [0, 0.6, 0.22, 0.24], [-0.12, 1.25, -0.2, 0.2], [0.18, 0.55, -0.22, 0.22]] as const) {
    const leaf = new THREE.Mesh(new THREE.SphereGeometry(r, 12, 9), leafMat);
    leaf.position.set(dx, dy, dz);
    plant.add(leaf);
  }
  plant.add(pot);
  plant.traverse((o) => { if (o instanceof THREE.Mesh) o.castShadow = true; });
  plant.position.set(-3.4, 0, 0.6);
  scene.add(plant);
  const plant2 = plant.clone();
  plant2.position.set(3.6, 0, -0.6);
  scene.add(plant2);

  // A stand with a floor plan, in the south-east corner. Clicking it opens the floor plan page.
  const stand = new THREE.Group();
  const mapInfo: Info = { url: '/map/', title: 'Floor plan', summary: 'See where this room sits on the building.', kind: 'map' };
  stand.userData = mapInfo;
  const base = new THREE.Mesh(new THREE.BoxGeometry(0.9, 1.0, 0.5), new THREE.MeshStandardMaterial({ color: '#7b5636', roughness: 0.8 }));
  base.position.y = 0.5;
  const panelMesh = new THREE.Mesh(
    new THREE.PlaneGeometry(1.1, 0.7),
    new THREE.MeshStandardMaterial({ map: mapTexture(cfg.title), roughness: 0.7 }),
  );
  panelMesh.position.set(0, 1.35, 0.27);
  stand.add(base, panelMesh);
  stand.position.set(3.3, 0, 2.6);
  stand.lookAt(0, 1.3, 0);
  clickable.add(stand);

  // Looking: drag to turn, drag up or down to tilt, or use the arrow keys.
  const ray = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const pick = (e: PointerEvent | MouseEvent): Info | null => {
    const r = canvas.getBoundingClientRect();
    ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    const hit = ray.intersectObjects(clickable.children, true)[0];
    if (!hit) return null;
    let o: THREE.Object3D | null = hit.object;
    while (o && !o.userData.url) o = o.parent;
    return o ? (o.userData as Info) : null;
  };
  const showPopup = (info: Info, e: MouseEvent) => {
    popup.replaceChildren();
    const head = document.createElement('strong');
    head.textContent = info.title;
    popup.appendChild(head);
    const hint = document.createElement('span');
    hint.textContent = info.kind === 'exhibit' ? 'Click to read the text'
      : info.kind === 'map' ? 'Click to open the floor plan'
      : 'Click to go through';
    popup.appendChild(hint);
    const r = host.getBoundingClientRect();
    popup.style.left = `${e.clientX - r.left + 14}px`;
    popup.style.top = `${e.clientY - r.top + 14}px`;
    popup.hidden = false;
  };

  // A click opens an exhibit's text, or goes to a doorway or the floor plan.
  const activate = (info: Info) => {
    if (info.kind === 'exhibit') openPanel(info);
    else window.location.href = info.url;
  };

  let drag: { x: number; y: number; moved: boolean } | null = null;
  canvas.addEventListener('pointerdown', (e) => {
    drag = { x: e.clientX, y: e.clientY, moved: false };
    canvas.setPointerCapture(e.pointerId);
    canvas.style.cursor = 'grabbing';
  });
  canvas.addEventListener('pointermove', (e) => {
    if (drag) {
      const dx = e.clientX - drag.x;
      const dy = e.clientY - drag.y;
      if (Math.abs(dx) + Math.abs(dy) > 4) drag.moved = true;
      yaw += dx * 0.004;
      pitch = Math.max(-0.5, Math.min(0.5, pitch + dy * 0.003));
      drag.x = e.clientX;
      drag.y = e.clientY;
      popup.hidden = true;
      applyCamera();
      return;
    }
    const info = pick(e);
    canvas.style.cursor = info ? 'pointer' : 'grab';
    if (info) showPopup(info, e); else popup.hidden = true;
  });
  canvas.addEventListener('pointerup', (e) => {
    const moved = drag?.moved;
    drag = null;
    canvas.style.cursor = 'grab';
    if (moved) return;
    const info = pick(e);
    if (info) activate(info);
  });
  canvas.addEventListener('pointerleave', () => { popup.hidden = true; });

  // Keyboard: the host is focusable, so arrows turn the view and Escape closes an open text.
  // The list below the room is still the full route for everyone.
  host.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { closePanel(); return; }
    const step = 0.12;
    if (e.key === 'ArrowLeft') yaw += step;
    else if (e.key === 'ArrowRight') yaw -= step;
    else if (e.key === 'ArrowUp') pitch = Math.min(0.5, pitch + 0.08);
    else if (e.key === 'ArrowDown') pitch = Math.max(-0.5, pitch - 0.08);
    else return;
    e.preventDefault();
    applyCamera();
  });

  const ro = new ResizeObserver(() => {
    const w = Math.max(1, host.clientWidth);
    const h = Math.max(1, host.clientHeight);
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    // On a tall screen (a phone held upright) widen the lens so the side walls stay in view.
    camera.fov = camera.aspect < 1
      ? Math.min(120, (2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(50)) / camera.aspect) * 180) / Math.PI)
      : 68;
    camera.updateProjectionMatrix();
    requestRender();
  });
  ro.observe(host);

  applyCamera();

  return () => {
    ro.disconnect();
    renderer.dispose();
    canvas.remove();
    popup.remove();
    panel.remove();
  };
}
