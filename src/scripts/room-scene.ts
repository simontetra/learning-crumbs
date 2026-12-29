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
const PLASTER = '#ebe5d3';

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
  if (wall === 2) {
    return [[3.6], [-3.6, 3.6], [-4, -3.3, 3.3], [-4, -3.3, 3.3, 4]][Math.min(count, 4) - 1] ?? [];
  }
  if (count === 1) return [0];
  return Array.from({ length: count }, (_, i) => -3.8 + (7.6 * i) / (count - 1));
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

function person(color: string, seated: boolean): THREE.Group {
  const g = new THREE.Group();
  const cloth = new THREE.MeshStandardMaterial({ color, roughness: 0.9 });
  const skin = new THREE.MeshStandardMaterial({ color: '#c99a74', roughness: 0.8 });
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.13, 16, 12), skin);
  if (seated) {
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.2, 0.6, 12), cloth);
    body.position.y = 0.75;
    head.position.y = 1.2;
    g.add(body, head);
  } else {
    const legs = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 0.8, 10), cloth);
    legs.position.y = 0.4;
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.2, 0.7, 12), cloth);
    body.position.y = 1.15;
    head.position.y = 1.66;
    g.add(legs, body, head);
  }
  return g;
}

export function mountRoom(host: HTMLElement, cfg: RoomConfig): () => void {
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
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
  scene.add(new THREE.HemisphereLight('#fff6e6', '#7a6a58', 1.2));
  for (const [x, z] of [[-2.5, -2.5], [2.5, -2.5], [-2.5, 2.5], [2.5, 2.5]]) {
    const lamp = new THREE.PointLight('#ffe7bd', 2.2, 12, 1.6);
    lamp.position.set(x, H - 0.5, z);
    scene.add(lamp);
  }

  // The room itself: floor, ceiling and four plastered walls.
  const woodTex = canvasTexture(256, 256, (ctx, w, h) => {
    const tones = ['#b58a5a', '#a87c4e', '#bd9362'];
    for (let x = 0; x < w; x += 32) {
      ctx.fillStyle = tones[(x / 32) % 3];
      ctx.fillRect(x, 0, 32, h);
      ctx.fillStyle = 'rgba(60,40,20,0.35)';
      ctx.fillRect(x, 0, 2, h);
    }
  });
  woodTex.wrapS = woodTex.wrapT = THREE.RepeatWrapping;
  woodTex.repeat.set(4, 4);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(2 * R, 2 * R), new THREE.MeshStandardMaterial({ map: woodTex, roughness: 0.7 }));
  floor.rotation.x = -Math.PI / 2;
  scene.add(floor);
  const ceiling = new THREE.Mesh(new THREE.PlaneGeometry(2 * R, 2 * R), new THREE.MeshStandardMaterial({ color: '#f6f1e4', roughness: 1 }));
  ceiling.rotation.x = Math.PI / 2;
  ceiling.position.y = H;
  scene.add(ceiling);

  const plasterTex = canvasTexture(256, 256, (ctx, w, h) => {
    ctx.fillStyle = PLASTER;
    ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 900; i++) {
      ctx.fillStyle = Math.random() < 0.5 ? 'rgba(255,255,255,0.12)' : 'rgba(90,80,60,0.05)';
      ctx.fillRect(Math.random() * w, Math.random() * h, 2, 2);
    }
  });
  plasterTex.wrapS = plasterTex.wrapT = THREE.RepeatWrapping;
  plasterTex.repeat.set(3, 1);
  const wallMat = new THREE.MeshStandardMaterial({ map: plasterTex, roughness: 0.95 });
  for (const w of WALLS) {
    const wall = new THREE.Mesh(new THREE.PlaneGeometry(2 * R, H), wallMat);
    wall.position.set(w.origin.x, H / 2, w.origin.z);
    wall.lookAt(wall.position.clone().add(w.normal));
    scene.add(wall);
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

  // Seating in the middle of the room, and two people looking at the exhibits.
  const bench = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.45, 0.6), new THREE.MeshStandardMaterial({ color: '#7b5636', roughness: 0.8 }));
  bench.position.set(0, 0.225, 0.6);
  scene.add(bench);
  const seated = person('#3d6a8c', true);
  seated.position.set(-0.5, 0.45, 0.6);
  scene.add(seated);
  const standing = person('#8a3b5c', false);
  standing.position.set(-1.8, 0, -1.2);
  scene.add(standing);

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
