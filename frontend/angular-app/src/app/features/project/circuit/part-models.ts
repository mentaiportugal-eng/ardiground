import {
  BoxGeometry,
  BufferGeometry,
  CanvasTexture,
  CylinderGeometry,
  DoubleSide,
  Group,
  Material,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PointLight,
  Quaternion,
  RingGeometry,
  Sprite,
  SpriteMaterial,
  SRGBColorSpace,
  Texture,
  Vector3,
} from 'three';
import { COLON_X, colonOn, DIGIT_X, DIGIT_Y, SEGMENT_PATHS } from './seven-segment';

/** The canvas draws the Uno at true size at this scale, so canvas layouts convert directly to mm. */
export const UNITS_PER_MM = 5.5;
export const MODULE_PIN_TOP_MM = 12;
export const HIGHLIGHT = 0xf77f00;
const BOARD_LENGTH_MM = 68.58;
const BOARD_WIDTH_MM = 53.34;

/** What the part shapes need to know: the same footprint the 2D artwork is drawn from. */
export interface ModelUnit {
  key: string;
  art: string;
  width: number;
  height: number;
  pins: { x: number; y: number }[];
  /** A settable part's value, such as a resistor's ohms. */
  value?: number | null;
}

/** The colours of resistor bands, digit 0 to 9. */
const BAND = ['#1b1b1b', '#7a4a1e', '#c62828', '#ef6c00', '#f9c80e', '#2e7d32', '#1565c0', '#7b1fa2', '#8a8a8a', '#f5f5f5'];
const GOLD = '#c9a227';

/** The four bands of a resistor: two digits, the multiplier and gold for 5 %. Null for odd values. */
export function resistorBands(ohms: number | null | undefined): string[] | null {
  if (!ohms || !Number.isFinite(ohms) || ohms < 1) return null;
  const exponent = Math.floor(Math.log10(ohms)) - 1;
  const digits = Math.round(ohms / 10 ** exponent);
  if (digits >= 100 || exponent < 0 || exponent > 9) return null;
  return [BAND[Math.floor(digits / 10)], BAND[digits % 10], BAND[exponent], GOLD];
}

/** The handles a running simulation changes on one part. */
export interface LiveHandles {
  led?: { material: MeshStandardMaterial; halo: Sprite; light?: PointLight };
  cap?: { mesh: Mesh; y: number };
  draw?: (segments: readonly number[] | null, brightness: number) => void;
  /** Shows what a simulated display draws (an image URL), or nothing. */
  screen?: (picture: string | null) => void;
  rings?: Mesh[];
}

/** A pin's place relative to the middle of its unrotated part, in mm. */
export function pinLocalMm(unit: Pick<ModelUnit, 'art' | 'width' | 'height'>, pin: { x: number; y: number }): { x: number; z: number } {
  if (unit.art === 'uno') {
    // Header positions from Arduino's board file, keyed by where the footprint draws each pin.
    const top = pin.y < unit.height / 2;
    let boardX: number;
    if (top) boardX = pin.x > 240 ? 63.5 - ((352 - pin.x) / 14) * 2.54 : 41.656 - ((232 - pin.x) / 14) * 2.54;
    else boardX = pin.x >= 244 ? 50.8 + ((pin.x - 244) / 14) * 2.54 : 30.48 + ((pin.x - 130) / 14) * 2.54;
    const boardY = top ? 50.8 : 2.54;
    return { x: boardX - BOARD_LENGTH_MM / 2, z: BOARD_WIDTH_MM / 2 - boardY };
  }
  if (unit.art === 'esp32') {
    // Espressif's ESP32-DevKitC V4 drawing: rows 25.40 mm apart, 19 pins on 2.54 mm, the last
    // 1.29 mm from the USB edge of the 48.26 mm board. The footprint draws the same order.
    const row = Math.round((pin.y - 66) / 14);
    return { x: pin.x < unit.width / 2 ? -12.7 : 12.7, z: 48.26 / 2 - 1.29 - (18 - row) * 2.54 };
  }
  return { x: (pin.x - unit.width / 2) / UNITS_PER_MM, z: (pin.y - unit.height / 2) / UNITS_PER_MM };
}

/** Builds the 3D stand-ins for parts that have no detailed model. */
export class PartBuilder {
  readonly handles = new Map<string, LiveHandles>();
  private readonly haloTextures = new Map<string, Texture>();

  dispose(): void {
    this.haloTextures.forEach((texture) => texture.dispose());
    this.haloTextures.clear();
  }

  halo(colour: string, size: number): Sprite {
    let texture = this.haloTextures.get(colour);
    if (!texture) {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 128;
      const g = canvas.getContext('2d')!;
      const glow = g.createRadialGradient(64, 64, 4, 64, 64, 64);
      glow.addColorStop(0, colour);
      glow.addColorStop(1, 'transparent');
      g.fillStyle = glow;
      g.fillRect(0, 0, 128, 128);
      texture = new CanvasTexture(canvas);
      texture.colorSpace = SRGBColorSpace;
      this.haloTextures.set(colour, texture);
    }
    const sprite = new Sprite(new SpriteMaterial({ map: texture, transparent: true, depthWrite: false }));
    sprite.scale.setScalar(size);
    sprite.visible = false;
    return sprite;
  }

  solid(color: number | string, roughness = 0.6, metalness = 0): MeshStandardMaterial {
    return new MeshStandardMaterial({ color, roughness, metalness });
  }

  add(part: Group, geometry: BufferGeometry, material: Material, x: number, y: number, z: number): Mesh {
    const mesh = new Mesh(geometry, material);
    mesh.position.set(x, y, z);
    part.add(mesh);
    return mesh;
  }

  slab(part: Group, w: number, d: number, y: number, h: number, color: number | string, x = 0, z = 0, roughness = 0.6, metalness = 0): void {
    this.add(part, new BoxGeometry(w, h, d), this.solid(color, roughness, metalness), x, y + h / 2, z);
  }

  can(part: Group, r: number, y: number, h: number, color: number | string, x = 0, z = 0, roughness = 0.5, metalness = 0): void {
    this.add(part, new CylinderGeometry(r, r, h, 32), this.solid(color, roughness, metalness), x, y + h / 2, z);
  }

  /** A round rod from a to b, such as a component lead. */
  rod(part: Group, a: Vector3, b: Vector3, r: number, material: Material): Mesh {
    const length = a.distanceTo(b);
    const mesh = new Mesh(new CylinderGeometry(r, r, length, 10), material);
    mesh.position.copy(a).add(b).multiplyScalar(0.5);
    mesh.quaternion.copy(new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), b.clone().sub(a).normalize()));
    part.add(mesh);
    return mesh;
  }

  /**
   * An axial resistor between its two pins: a tan body with its value's colour bands, lying
   * a few millimetres up, and leads bent down to the pins.
   */
  private resistor(part: Group, pins: { x: number; z: number }[], ohms: number | null | undefined): void {
    const [p0, p1] = pins.length >= 2 ? pins : [{ x: -5, z: 0 }, { x: 5, z: 0 }];
    const a = new Vector3(p0.x, 0, p0.z);
    const b = new Vector3(p1.x, 0, p1.z);
    const span = a.distanceTo(b);
    const axis = b.clone().sub(a).normalize();
    const mid = a.clone().add(b).multiplyScalar(0.5);
    const lift = 3.2;
    const length = Math.min(6.3, span * 0.6);
    const radius = 1.15;
    const body = new Mesh(new CylinderGeometry(radius, radius, length, 24), this.solid('#d9c7a1', 0.55));
    body.position.copy(mid).setY(lift);
    body.quaternion.setFromUnitVectors(new Vector3(0, 1, 0), axis);
    part.add(body);
    // Rounded shoulders at both ends, a little wider than the body, as on a real part.
    for (const side of [-1, 1]) {
      const cap = new Mesh(new CylinderGeometry(radius * 1.12, radius * 1.12, length * 0.2, 24), this.solid('#d9c7a1', 0.55));
      cap.position.copy(mid).addScaledVector(axis, side * length * 0.38).setY(lift);
      cap.quaternion.copy(body.quaternion);
      part.add(cap);
    }
    const bands = resistorBands(ohms) ?? [];
    const at = [-0.26, -0.12, 0.02, 0.3];
    bands.forEach((colour, i) => {
      const band = new Mesh(new CylinderGeometry(radius * 1.03, radius * 1.03, length * 0.07, 24), this.solid(colour, colour === GOLD ? 0.3 : 0.5, colour === GOLD ? 0.8 : 0));
      band.position.copy(mid).addScaledVector(axis, at[i] * length).setY(lift);
      band.quaternion.copy(body.quaternion);
      part.add(band);
    });
    const lead = this.solid('#c9c5b8', 0.35, 1);
    const endA = mid.clone().addScaledVector(axis, -length / 2).setY(lift);
    const endB = mid.clone().addScaledVector(axis, length / 2).setY(lift);
    const kneeA = a.clone().setY(lift);
    const kneeB = b.clone().setY(lift);
    this.rod(part, endA, kneeA, 0.3, lead);
    this.rod(part, endB, kneeB, 0.3, lead);
    this.rod(part, kneeA, a, 0.3, lead);
    this.rod(part, kneeB, b, 0.3, lead);
  }

  /** A recognisable stand-in, drawn from the same footprint as the 2D artwork. */
  simplified(part: Group, unit: ModelUnit): void {
    const w = unit.width / UNITS_PER_MM;
    const d = unit.height / UNITS_PER_MM;
    const pcbY = 8;
    const pins = unit.pins.map((p) => pinLocalMm(unit, p));
    switch (unit.art) {
      case 'resistor':
        this.resistor(part, pins, unit.value);
        return;
      case 'led': {
        const z = pins[0]?.z ?? 0;
        const lens = new MeshStandardMaterial({ color: '#d42a22', roughness: 0.18, metalness: 0, transparent: true, opacity: 0.9 });
        this.add(part, new CylinderGeometry(2.5, 2.5, 5.5, 28), lens, 0, 15.75, z);
        this.add(part, new CylinderGeometry(0.9, 2.5, 2.2, 28), lens, 0, 19.6, z);
        this.can(part, 3, 12, 1, '#b81f1f', 0, z, 0.3);
        for (const p of pins) this.slab(part, 0.5, 0.5, 0, 12, '#c9c5b8', p.x, p.z, 0.4, 1);
        const halo = this.halo('#ff3a2a', 26);
        halo.position.set(0, 17, z);
        part.add(halo);
        // A lit LED throws red light on the mat and nearby parts.
        const light = new PointLight(0xff3020, 0, 60, 2);
        light.position.set(0, 18, z);
        part.add(light);
        this.handles.set(unit.key, { led: { material: lens, halo, light } });
        return;
      }
      case 'button': {
        this.slab(part, 12, 12, 0.5, 3.5, '#b6bdc3', 0, 0, 0.4, 0.8);
        const capY = 5.3;
        const cap = this.add(part, new CylinderGeometry(3.5, 3.5, 2.6, 32), this.solid('#1d1f22', 0.5), 0, capY, 0);
        for (const p of pins) this.slab(part, Math.abs(p.x) || 1, 1.2, 0.3, 0.5, '#c9c5b8', p.x / 2, p.z, 0.4, 1);
        this.handles.set(unit.key, { cap: { mesh: cap, y: capY } });
        return;
      }
      case 'buzzer': {
        this.can(part, 7.6, 0.6, 9, '#17191b', 0, 0, 0.45);
        this.can(part, 4.9, 9.6, 0.2, '#2a2d30', 0, 0, 0.5);
        this.can(part, 1.1, 9.8, 0.1, '#b08d3c', 0, 0, 0.35, 1);
        for (const p of pins) this.slab(part, 0.6, 0.6, 0, 1, '#c9c5b8', p.x, p.z, 0.4, 1);
        const rings = [0, 1, 2].map(() => {
          const ring = new Mesh(new RingGeometry(7.4, 8, 40), new MeshBasicMaterial({ color: HIGHLIGHT, transparent: true, side: DoubleSide, depthWrite: false }));
          ring.rotation.x = -Math.PI / 2;
          ring.position.y = 10.6;
          ring.visible = false;
          part.add(ring);
          return ring;
        });
        this.handles.set(unit.key, { rings });
        return;
      }
    }
    const colour = unit.art === 'esp32' ? '#1a1d1f' : unit.art === 'mega' ? '#0d7c86' : unit.art === 'pico' ? '#1d7a4c' : '#1461a3';
    this.slab(part, w, d, pcbY, 1.6, colour);
    const top = pcbY + 1.6;
    for (const p of pins) this.slab(part, 0.64, 0.64, 0, MODULE_PIN_TOP_MM, '#c9a85c', p.x, p.z, 0.35, 1);
    switch (unit.art) {
      case 'tm1637':
        this.handles.set(unit.key, { draw: this.display(part, top) });
        break;
      case 'oled':
      case 'tft':
        this.handles.set(unit.key, { screen: this.screen(part, w * 0.86, d * 0.7, top, d * 0.05, unit.art === 'oled' ? 2 : 1.25) });
        break;
      case 'sonar':
        for (const side of [-1, 1]) {
          this.can(part, 8, top, 12, '#b6bdc3', side * (w / 2 - 10.5), -1.6, 0.35, 0.9);
          this.can(part, 6, top + 12, 0.1, '#3f454a', side * (w / 2 - 10.5), -1.6);
        }
        break;
      case 'dht':
        this.slab(part, w * 0.9, d * 0.8, top, 7.5, '#e6e4dc', 0, -d * 0.06);
        break;
      case 'esp32':
      case 'nano':
      case 'pico':
      case 'mega':
        this.slab(part, w * 0.4, Math.min(d * 0.25, w * 0.4), top, 1.2, '#17191b', 0, 0);
        this.slab(part, 8, 7, top, 3.2, '#c9cfd4', 0, unit.art === 'esp32' ? d / 2 - 3 : -d / 2 + 3, 0.35, 0.9);
        break;
      default:
        this.slab(part, Math.min(11, w * 0.5), 4.5, top, 1.2, '#17191b', 0, -d / 2 + 6);
    }
  }

  /**
   * A display's glass, its top face showing what the simulation draws on it. `aspect` is the
   * panel's width over its height, so the picture keeps its shape.
   */
  private screen(part: Group, width: number, depth: number, y: number, z: number, aspect: number): (picture: string | null) => void {
    const canvas = document.createElement('canvas');
    canvas.height = 128;
    canvas.width = Math.round(128 * aspect);
    const g = canvas.getContext('2d')!;
    g.imageSmoothingEnabled = false;
    const texture = new CanvasTexture(canvas);
    texture.colorSpace = SRGBColorSpace;
    const dark = () => {
      g.fillStyle = '#0c0f12';
      g.fillRect(0, 0, canvas.width, canvas.height);
      texture.needsUpdate = true;
    };
    dark();
    let shown: string | null = null;
    const show = (picture: string | null) => {
      if (picture === shown) return;
      shown = picture;
      if (!picture) {
        dark();
        return;
      }
      const image = new Image();
      image.onload = () => {
        // A newer picture may have arrived while this one loaded.
        if (shown !== picture) return;
        g.drawImage(image, 0, 0, canvas.width, canvas.height);
        texture.needsUpdate = true;
        this.onChange?.();
      };
      image.src = picture;
    };
    const side = this.solid('#0c0f12');
    // Unlit, so the picture stays bright whatever the view's lighting.
    const face = new MeshBasicMaterial({ map: texture });
    const mesh = new Mesh(new BoxGeometry(width, 1.4, depth), [side, side, face, side, side, side]);
    mesh.position.set(0, y + 0.7, z);
    part.add(mesh);
    return show;
  }

  /** Called when something drawn later (a display's picture) needs the view drawn again. */
  onChange: (() => void) | null = null;

  /** The module's window, using the same digit geometry as the 2D artwork. */
  private display(part: Group, y: number): (segments: readonly number[] | null, brightness: number) => void {
    const scale = 2;
    const left = 18;
    const top = 14;
    const canvas = document.createElement('canvas');
    canvas.width = 195 * scale;
    canvas.height = 84 * scale;
    const g = canvas.getContext('2d')!;
    const texture = new CanvasTexture(canvas);
    texture.colorSpace = SRGBColorSpace;
    const shapes = SEGMENT_PATHS.map((d) => new Path2D(d));
    let drawn = '';
    const draw = (segments: readonly number[] | null, brightness: number) => {
      const key = `${segments?.join() ?? ''}/${brightness}`;
      if (key === drawn) return;
      drawn = key;
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.globalAlpha = 1;
      g.shadowBlur = 0;
      g.fillStyle = '#0b0c0d';
      g.fillRect(0, 0, canvas.width, canvas.height);
      const on = 0.6 + brightness * 0.057;
      const paint = (lit: boolean) => {
        g.globalAlpha = lit ? on : 1;
        g.fillStyle = lit ? '#ff3b30' : '#2a1110';
        g.shadowColor = '#ff3b30';
        g.shadowBlur = lit ? 12 : 0;
      };
      DIGIT_X.forEach((x, digit) => {
        g.setTransform(scale, 0, 0, scale, (x - left) * scale, (DIGIT_Y - top) * scale);
        shapes.forEach((shape, bit) => {
          paint(Boolean(segments && (segments[digit] >> bit) & 1));
          g.fill(shape);
        });
      });
      g.setTransform(scale, 0, 0, scale, -left * scale, -top * scale);
      paint(Boolean(segments && colonOn(segments)));
      for (const offset of [18, 44]) {
        g.beginPath();
        g.arc(COLON_X, DIGIT_Y + offset, 3.5, 0, Math.PI * 2);
        g.fill();
      }
      texture.needsUpdate = true;
    };
    draw(null, 0);
    const side = this.solid('#101214');
    // Unlit, so the digits stay bright whatever the view's lighting.
    const face = new MeshBasicMaterial({ map: texture });
    const mesh = new Mesh(new BoxGeometry(195 / UNITS_PER_MM, 6, 84 / UNITS_PER_MM), [side, side, face, side, side, side]);
    mesh.position.set(0, y + 3, -10 / UNITS_PER_MM);
    part.add(mesh);
    return draw;
  }
}
