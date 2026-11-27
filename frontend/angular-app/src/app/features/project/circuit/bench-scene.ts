import {
  Box3,
  CanvasTexture,
  Color,
  DirectionalLight,
  Fog,
  HemisphereLight,
  Mesh,
  MeshStandardMaterial,
  Object3D,
  PlaneGeometry,
  RepeatWrapping,
  Scene,
  SRGBColorSpace,
  Vector3,
} from 'three';

/** One tile of the mat: 50 mm, with a line every 5 mm and a stronger one every 10 mm. */
const TILE_MM = 50;

interface BenchColours {
  background: number;
  mat: string;
  minor: string;
  major: string;
  sky: number;
  ground: number;
}

const LIGHT: BenchColours = { background: 0xe7e4dc, mat: '#56707c', minor: 'rgb(255 255 255 / 7%)', major: 'rgb(255 255 255 / 20%)', sky: 0xfff8ee, ground: 0x6c7a80 };
const DARK: BenchColours = { background: 0x1a1a18, mat: '#2f3c42', minor: 'rgb(255 255 255 / 5%)', major: 'rgb(255 255 255 / 13%)', sky: 0xe8ecf0, ground: 0x30363a };

function matTexture(colours: BenchColours): CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const g = canvas.getContext('2d')!;
  g.fillStyle = colours.mat;
  g.fillRect(0, 0, size, size);
  const step = size / (TILE_MM / 5);
  for (let i = 0; i <= TILE_MM / 5; i++) {
    const major = i % 2 === 0;
    g.strokeStyle = major ? colours.major : colours.minor;
    g.lineWidth = major ? 2 : 1;
    const at = Math.round(i * step) + 0.5;
    g.beginPath();
    g.moveTo(at, 0);
    g.lineTo(at, size);
    g.moveTo(0, at);
    g.lineTo(size, at);
    g.stroke();
  }
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.wrapS = texture.wrapT = RepeatWrapping;
  texture.anisotropy = 8;
  return texture;
}

/**
 * The bench the circuit sits on: a cutting mat ruled in millimetres, soft daylight from above
 * with one light that casts shadows, and fog so the mat fades out instead of ending.
 */
export class BenchScene {
  private readonly floor: Mesh<PlaneGeometry, MeshStandardMaterial>;
  private readonly key = new DirectionalLight(0xffffff, 2.1);
  private readonly fill = new DirectionalLight(0xdfe8ff, 0.45);
  private readonly sky = new HemisphereLight(LIGHT.sky, LIGHT.ground, 0.9);
  private texture: CanvasTexture;

  constructor(private readonly scene: Scene) {
    this.texture = matTexture(LIGHT);
    this.floor = new Mesh(new PlaneGeometry(1, 1), new MeshStandardMaterial({ map: this.texture, roughness: 0.92, metalness: 0 }));
    this.floor.rotation.x = -Math.PI / 2;
    this.floor.position.y = -0.05;
    this.floor.receiveShadow = true;
    this.floor.userData['bench'] = true;
    this.key.castShadow = true;
    this.key.shadow.mapSize.set(2048, 2048);
    this.key.shadow.bias = -0.0004;
    this.key.shadow.normalBias = 0.4;
    this.key.shadow.radius = 4;
    scene.add(this.floor, this.key, this.key.target, this.fill, this.sky);
    this.setTheme(false);
  }

  setTheme(dark: boolean): void {
    const colours = dark ? DARK : LIGHT;
    this.texture.dispose();
    this.texture = matTexture(colours);
    this.floor.material.map = this.texture;
    this.floor.material.needsUpdate = true;
    this.scene.background = new Color(colours.background);
    this.scene.fog = new Fog(colours.background, 1, 2);
    this.sky.color.set(colours.sky);
    this.sky.groundColor.set(colours.ground);
    this.sky.intensity = dark ? 0.6 : 0.9;
  }

  /** Sizes the mat, the fog and the shadow to the circuit, so shadows stay sharp. */
  fit(box: Box3): void {
    if (box.isEmpty()) return;
    const centre = box.getCenter(new Vector3());
    const size = box.getSize(new Vector3());
    const radius = Math.max(size.x, size.z, 80) / 2;
    const span = radius * 2 + 900;
    this.floor.scale.set(span, span, 1);
    this.floor.position.set(centre.x, -0.05, centre.z);
    this.texture.repeat.set(span / TILE_MM, span / TILE_MM);
    // The grid lines stay on whole millimetres whatever the mat's size.
    this.texture.offset.set(((centre.x - span / 2) / TILE_MM) % 1, ((-centre.z - span / 2) / TILE_MM) % 1);
    const fog = this.scene.fog as Fog;
    fog.near = radius * 3.2;
    fog.far = radius * 3.2 + 700;
    this.key.position.set(centre.x - radius * 1.1, radius * 3 + 160, centre.z + radius * 1.4);
    this.key.target.position.copy(centre);
    this.fill.position.set(centre.x + radius * 1.5, radius * 1.5 + 60, centre.z - radius);
    const camera = this.key.shadow.camera;
    const reach = radius + 40;
    camera.left = -reach;
    camera.right = reach;
    camera.top = reach;
    camera.bottom = -reach;
    camera.near = 1;
    camera.far = radius * 8 + 600;
    camera.updateProjectionMatrix();
  }

  /** Every mesh under `root` casts and receives shadows (the bench itself only receives). */
  shade(root: Object3D): void {
    root.traverse((object) => {
      const mesh = object as Mesh;
      if (!mesh.isMesh || mesh.userData['bench'] || mesh.userData['noShadow']) return;
      const material = mesh.material as MeshStandardMaterial | MeshStandardMaterial[];
      // Only the mat fades into the fog; a part far from the camera stays clear.
      for (const m of Array.isArray(material) ? material : [material]) if (m) m.fog = false;
      const visible = Array.isArray(material) ? material.some((m) => m.visible !== false) : material?.visible !== false;
      mesh.castShadow = visible && !(Array.isArray(material) ? false : material?.transparent);
      mesh.receiveShadow = visible;
    });
  }

  dispose(): void {
    this.texture.dispose();
    this.floor.geometry.dispose();
    this.floor.material.dispose();
  }
}
