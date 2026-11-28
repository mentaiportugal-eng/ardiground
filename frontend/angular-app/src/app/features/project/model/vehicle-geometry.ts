import { BoxGeometry, BufferGeometry, CylinderGeometry, ExtrudeGeometry, Shape, SphereGeometry } from 'three';
import type { Decoration } from './enclosure-geometry';

/**
 * The "vehicle" enclosure style: the electronics box rides on a chassis plate with two driven
 * wheels and their gear motors at the back, and a ball caster (three wheels) or a second pair
 * of wheels (four) at the front. An ultrasonic sensor, when the project has one, looks forward
 * from a bracket on the nose.
 *
 * Coordinates are the enclosure's: millimetres, X across, Z along (front is +Z), the box's base
 * at y = 0. The chassis sits under the box, so the wheels reach below it; `groundY` is where
 * they touch the floor, for the viewer to put its grid there.
 */

/** A hobby "TT" gear motor and its 65 mm wheel, the usual parts for a small robot car. */
const PLATE_MM = 3;
const MOTOR = { length: 64, width: 22, height: 19 };
const WHEEL = { radius: 33, width: 26 };
const CASTER_BALL = 9;

export interface VehicleColours {
  chassis: string;
  motor: string;
  tyre: string;
  hub: string;
  sensor: string;
  metal: string;
}

export const VEHICLE_COLOURS: VehicleColours = {
  chassis: '#33393d',
  motor: '#f2c230',
  tyre: '#1b1d20',
  hub: '#e8e5dc',
  sensor: '#1f6fb2',
  metal: '#c9cdd1',
};

export interface VehicleParts {
  decorations: Decoration[];
  groundY: number;
  /** The chassis outline, for the size readout: across and along. */
  chassis: { width: number; length: number };
}

function roundedPlate(width: number, length: number, radius: number, thickness: number): BufferGeometry {
  const r = Math.min(radius, width / 2 - 0.5, length / 2 - 0.5);
  const w = width / 2;
  const l = length / 2;
  const shape = new Shape();
  shape.moveTo(-w + r, -l);
  shape.lineTo(w - r, -l);
  shape.quadraticCurveTo(w, -l, w, -l + r);
  shape.lineTo(w, l - r);
  shape.quadraticCurveTo(w, l, w - r, l);
  shape.lineTo(-w + r, l);
  shape.quadraticCurveTo(-w, l, -w, l - r);
  shape.lineTo(-w, -l + r);
  shape.quadraticCurveTo(-w, -l, -w + r, -l);
  // Drawn in X/Y, then turned flat so its thickness is along Y and its length along Z.
  return new ExtrudeGeometry(shape, { depth: thickness, bevelEnabled: false, curveSegments: 6 }).rotateX(Math.PI / 2);
}

/** A wheel on an axle along X: tyre, and a lighter hub on the outer face. */
function wheel(x: number, y: number, z: number, outward: number, c: VehicleColours): Decoration[] {
  const tyre = new CylinderGeometry(WHEEL.radius, WHEEL.radius, WHEEL.width, 40).rotateZ(Math.PI / 2);
  const hub = new CylinderGeometry(WHEEL.radius * 0.55, WHEEL.radius * 0.55, 2, 32).rotateZ(Math.PI / 2);
  return [
    { geometry: tyre, color: c.tyre, x, y, z, onLid: false },
    { geometry: hub, color: c.hub, x: x + outward * (WHEEL.width / 2 + 0.6), y, z, onLid: false },
  ];
}

export function vehicleParts(
  box: { width: number; depth: number },
  wheels: number,
  hasUltrasonic: boolean,
  c: VehicleColours = VEHICLE_COLOURS,
): VehicleParts {
  // The plate reaches past the box: room for the motors beside it and a nose for the sensor.
  const plateWidth = Math.max(box.width + 16, MOTOR.length * 2 + 8);
  const plateLength = box.depth + 46;
  const plateTop = 0;
  const plateBottom = plateTop - PLATE_MM;
  const half = plateWidth / 2;
  const axleY = plateBottom - MOTOR.height / 2;
  const groundY = axleY - WHEEL.radius;
  const rearZ = -plateLength / 2 + MOTOR.width / 2 + 8;
  const frontZ = plateLength / 2 - MOTOR.width / 2 - 8;
  const wheelX = half + WHEEL.width / 2 + 2;

  const parts: Decoration[] = [];
  parts.push({ geometry: roundedPlate(plateWidth, plateLength, 10, PLATE_MM), color: c.chassis, x: 0, y: plateTop, z: 0, onLid: false });

  // Driven wheels at the back, each with its gear motor under the plate.
  for (const side of [-1, 1]) {
    parts.push({
      geometry: new BoxGeometry(MOTOR.length, MOTOR.height, MOTOR.width),
      color: c.motor,
      x: side * (half - MOTOR.length / 2),
      y: axleY,
      z: rearZ,
      onLid: false,
    });
    parts.push({ geometry: new CylinderGeometry(2.5, 2.5, 6, 12).rotateZ(Math.PI / 2), color: c.metal, x: side * (half + 1), y: axleY, z: rearZ, onLid: false });
    parts.push(...wheel(side * wheelX, axleY, rearZ, side, c));
  }

  if (wheels >= 4) {
    // A second pair at the front, on their own motors (four-wheel drive).
    for (const side of [-1, 1]) {
      parts.push({ geometry: new BoxGeometry(MOTOR.length, MOTOR.height, MOTOR.width), color: c.motor, x: side * (half - MOTOR.length / 2), y: axleY, z: frontZ, onLid: false });
      parts.push(...wheel(side * wheelX, axleY, frontZ, side, c));
    }
  } else {
    // A ball caster under the nose: a post down from the plate and the ball on the floor.
    const ballY = groundY + CASTER_BALL;
    const postTop = plateBottom;
    const postBottom = ballY + CASTER_BALL * 0.6;
    const postHeight = Math.max(2, postTop - postBottom);
    parts.push({ geometry: new CylinderGeometry(7, 9, postHeight, 24), color: c.metal, x: 0, y: postBottom + postHeight / 2, z: frontZ, onLid: false });
    parts.push({ geometry: new SphereGeometry(CASTER_BALL, 24, 16), color: c.metal, x: 0, y: ballY, z: frontZ, onLid: false });
  }

  if (hasUltrasonic) {
    // An HC-SR04 standing on the nose, its two transducers looking forward (+Z).
    const noseZ = plateLength / 2 - 4;
    const boardY = plateTop + 12;
    parts.push({ geometry: new BoxGeometry(45, 20, 1.6), color: c.sensor, x: 0, y: boardY, z: noseZ, onLid: false });
    parts.push({ geometry: new BoxGeometry(45, 3, 10), color: c.chassis, x: 0, y: plateTop + 1.5, z: noseZ - 4, onLid: false });
    for (const side of [-1, 1]) {
      parts.push({ geometry: new CylinderGeometry(8, 8, 12, 28).rotateX(Math.PI / 2), color: c.metal, x: side * 13, y: boardY, z: noseZ + 6.8, onLid: false });
    }
  }

  return { decorations: parts, groundY, chassis: { width: plateWidth + WHEEL.width * 2 + 4, length: plateLength } };
}
