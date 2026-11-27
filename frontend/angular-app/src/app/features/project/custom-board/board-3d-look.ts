/**
 * What each part of a custom board looks like in 3D. A KiCad footprint says what kind of part it
 * is (a terminal block, a relay, a 0603 resistor), and the courtyard its footprint. KiCad's own
 * 3D models aren't shipped, so each part is drawn as a body of the right kind, size and colour.
 * Heights come from the part family's usual body height, or from the footprint's own name
 * (`L_12x12mm_H8mm`); they are for looking at the board, not for a mechanical check.
 */

export type BodyShape = 'box' | 'cylinder';

export interface PartLook {
  /** What the part is, for the legend and the tooltip. */
  kind: string;
  shape: BodyShape;
  color: string;
  /** Body height above the board, mm. */
  height: number;
  /** A body per row of pins (a socket or a header), not one over the whole courtyard. */
  rows?: boolean;
  /** Gold pins standing up out of a header. */
  pins?: number;
  /** Screw heads on top, one per pad (a terminal block). */
  screws?: boolean;
  /** A dome on top (a through-hole LED). */
  dome?: boolean;
  /** A module that plugs into this socket, drawn above it (an ESP32 board). */
  module?: boolean;
  /** Metal tab or can, drawn as a lighter top plate. */
  metal?: boolean;
}

const BLACK = '#17191c';

/** The footprint's name without its library: `Relay_THT:Relay_SPDT_Omron-G5LE-1` to `relay_spdt_omron-g5le-1`. */
function nameOf(footprint: string): { library: string; name: string } {
  const at = footprint.indexOf(':');
  return {
    library: (at < 0 ? '' : footprint.slice(0, at)).toLowerCase(),
    name: (at < 0 ? footprint : footprint.slice(at + 1)).toLowerCase(),
  };
}

function number(text: string | undefined, fallback: number): number {
  const value = text === undefined ? NaN : parseFloat(text);
  return Number.isFinite(value) ? value : fallback;
}

/** When a footprint isn't known, the schematic reference letters say roughly what a part is. */
function fromReference(ref: string): PartLook {
  const letters = /^[A-Za-z]+/.exec(ref)?.[0].toUpperCase() ?? '';
  switch (letters) {
    case 'R':
      return { kind: 'Resistor', shape: 'box', color: '#15161a', height: 0.55 };
    case 'C':
      return { kind: 'Capacitor', shape: 'box', color: '#b58d57', height: 1 };
    case 'L':
      return { kind: 'Inductor', shape: 'box', color: '#2a2c30', height: 8 };
    case 'D':
      return { kind: 'Diode', shape: 'box', color: '#1b1c1f', height: 1.5 };
    case 'Q':
      return { kind: 'Transistor', shape: 'box', color: BLACK, height: 1.1 };
    case 'U':
      return { kind: 'Chip', shape: 'box', color: BLACK, height: 1.75 };
    case 'K':
      return { kind: 'Relay', shape: 'box', color: BLACK, height: 15.7 };
    case 'F':
      return { kind: 'Fuse', shape: 'box', color: '#d9d2bd', height: 1 };
    case 'J':
      return { kind: 'Connector', shape: 'box', color: '#37a85a', height: 10, screws: true };
    default:
      return { kind: 'Part', shape: 'box', color: '#555a60', height: 2 };
  }
}

export function lookOf(footprint: string | null | undefined, ref = ''): PartLook {
  if (!footprint) return fromReference(ref);
  const { library, name } = nameOf(footprint);

  if (name.includes('esp32') || name.includes('devkit')) {
    return { kind: 'Controller socket', shape: 'box', color: BLACK, height: 8.5, rows: true, module: true };
  }
  if (library.includes('terminalblock') || name.includes('terminalblock') || name.includes('screw_terminal')) {
    return { kind: 'Terminal block', shape: 'box', color: '#37a85a', height: 10, screws: true };
  }
  if (library.includes('relay') || name.startsWith('relay')) {
    return { kind: 'Relay', shape: 'box', color: BLACK, height: 15.7 };
  }
  if (library.includes('pinsocket') || name.includes('pinsocket') || name.includes('socket')) {
    return { kind: 'Socket', shape: 'box', color: BLACK, height: 8.5, rows: true };
  }
  if (library.includes('pinheader') || name.includes('pinheader') || library.startsWith('connector')) {
    return { kind: 'Pin header', shape: 'box', color: BLACK, height: 2.5, rows: true, pins: 6 };
  }
  if (library.includes('inductor') || name.startsWith('l_')) {
    return { kind: 'Inductor', shape: 'box', color: '#2a2c30', height: number(/_h([\d.]+)mm/.exec(name)?.[1], 4) };
  }
  const radial = /cp_radial_d([\d.]+)mm/.exec(name) ?? /c_radial_d([\d.]+)mm/.exec(name);
  if (radial) {
    const d = number(radial[1], 8);
    return { kind: 'Capacitor', shape: 'cylinder', color: '#1d3f78', height: d * 1.3, metal: true };
  }
  const elec = /cp_elec_([\d.]+)x([\d.]+)/.exec(name);
  if (elec) return { kind: 'Capacitor', shape: 'cylinder', color: '#25272b', height: number(elec[2], 7), metal: true };
  if (library.includes('tantalum') || name.startsWith('cp_eia')) {
    return { kind: 'Capacitor', shape: 'box', color: '#d9a21b', height: 2.9 };
  }
  if (library.includes('led_tht') || name.startsWith('led_d')) {
    return { kind: 'LED', shape: 'cylinder', color: '#d62828', height: 6, dome: true };
  }
  if (library.includes('led_smd') || name.startsWith('led_')) {
    return { kind: 'LED', shape: 'box', color: '#efe7cf', height: 0.8 };
  }
  if (library.includes('potentiometer') || name.includes('trimmer')) {
    return { kind: 'Trimmer', shape: 'box', color: '#2a63d6', height: 4.3 };
  }
  if (library.includes('crystal') || name.includes('crystal')) {
    return { kind: 'Crystal', shape: 'box', color: '#c4c9cf', height: 3.5, metal: true };
  }
  if (library.includes('fuse') || name.startsWith('fuse')) {
    return { kind: 'Fuse', shape: 'box', color: '#d9d2bd', height: 1 };
  }
  if (name.includes('to-263') || name.includes('to_263') || name.includes('to-252') || name.includes('dpak')) {
    return { kind: 'Regulator', shape: 'box', color: BLACK, height: 4.5, metal: true };
  }
  if (name.startsWith('sot-23') || name.startsWith('sot23')) {
    return { kind: 'Transistor', shape: 'box', color: BLACK, height: 1.1 };
  }
  if (name.includes('dip')) return { kind: 'Chip', shape: 'box', color: BLACK, height: 4.2 };
  if (/soic|so-|tssop|htssop|htsop|msop|ssop|qfn|dfn|qfp|lqfp|sop/.test(name) || library.startsWith('package_so')) {
    return { kind: 'Chip', shape: 'box', color: BLACK, height: name.includes('28w') ? 2.65 : 1.75 };
  }
  if (library.includes('diode') || name.startsWith('d_')) {
    const big = /d_sm[abc]/.test(name);
    return { kind: 'Diode', shape: 'box', color: '#1b1c1f', height: big ? 2.3 : 1 };
  }
  if (library.includes('resistor') || name.startsWith('r_')) {
    return { kind: 'Resistor', shape: 'box', color: '#15161a', height: 0.55 };
  }
  if (library.includes('capacitor') || name.startsWith('c_')) {
    const size = /_(\d{4})_/.exec(name)?.[1];
    const height = size === '1210' || size === '1206' ? 1.6 : size === '0805' ? 1 : 0.8;
    return { kind: 'Capacitor', shape: 'box', color: '#b58d57', height };
  }
  return { kind: 'Part', shape: 'box', color: '#555a60', height: 2 };
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * The bodies of a socket or header: one per row of pads. Pads within `gap` of each other
 * (2.54 mm pitch plus a margin) belong to one row, and each row is its pads' box grown by
 * `margin`.
 */
export function padRows(pads: readonly { x: number; y: number }[], gap = 2.8, margin = 1.3): Rect[] {
  const parent = pads.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  for (let i = 0; i < pads.length; i++) {
    for (let j = i + 1; j < pads.length; j++) {
      if (Math.hypot(pads[i].x - pads[j].x, pads[i].y - pads[j].y) <= gap) parent[find(i)] = find(j);
    }
  }
  const groups = new Map<number, { x: number; y: number }[]>();
  pads.forEach((pad, i) => groups.set(find(i), [...(groups.get(find(i)) ?? []), pad]));
  return [...groups.values()].map((group) => {
    const xs = group.map((p) => p.x);
    const ys = group.map((p) => p.y);
    const x = Math.min(...xs) - margin;
    const y = Math.min(...ys) - margin;
    return { x, y, width: Math.max(...xs) + margin - x, height: Math.max(...ys) + margin - y };
  });
}
