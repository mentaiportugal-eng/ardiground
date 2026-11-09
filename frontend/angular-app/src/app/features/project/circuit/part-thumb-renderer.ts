import { Box3, DirectionalLight, Group, Material, Mesh, Object3D, PerspectiveCamera, PMREMGenerator, Scene, Vector3, WebGLRenderer } from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { ModelUnit, PartBuilder } from './part-models';

export interface ThumbJob extends Omit<ModelUnit, 'key'> {
  slug: string;
  modelUrl?: string | null;
}

// Four times the size shown in the list, so it stays sharp on high-density screens.
const WIDTH = 232;
const HEIGHT = 184;
const VIEW = new Vector3(-0.5, 0.85, 0.8).normalize();

/** Draws catalogue parts one at a time on a single canvas. */
export class ThumbRenderer {
  private readonly renderer = new WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(24, WIDTH / HEIGHT, 1, 4000);
  private readonly builder = new PartBuilder();

  constructor() {
    this.renderer.setSize(WIDTH, HEIGHT, false);
    this.renderer.setClearColor(0x000000, 0);
    const environment = new PMREMGenerator(this.renderer);
    this.scene.environment = environment.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.75;
    environment.dispose();
    const key = new DirectionalLight(0xffffff, 1.0);
    key.position.set(-1, 2, 1.5);
    this.scene.add(key);
  }

  async render(job: ThumbJob): Promise<string> {
    const part = new Group();
    if (job.modelUrl) {
      const gltf = await new GLTFLoader().loadAsync(job.modelUrl);
      gltf.scene.scale.setScalar(1000); // GLB files are in metres.
      part.add(gltf.scene);
    } else {
      this.builder.simplified(part, { ...job, key: job.slug });
    }
    this.scene.add(part);
    const box = new Box3().setFromObject(part);
    const centre = box.getCenter(new Vector3());
    const radius = box.getSize(new Vector3()).length() / 2;
    const distance = (radius / Math.sin((this.camera.fov * Math.PI) / 360)) * 0.92;
    this.camera.position.copy(centre).addScaledVector(VIEW, distance);
    this.camera.lookAt(centre);
    this.renderer.render(this.scene, this.camera);
    const url = this.renderer.domElement.toDataURL('image/png');
    this.scene.remove(part);
    this.builder.handles.clear();
    this.release(part);
    return url;
  }

  dispose(): void {
    this.builder.dispose();
    this.scene.environment?.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }

  private release(object: Object3D): void {
    object.children.forEach((child) => this.release(child));
    const mesh = object as Mesh;
    mesh.geometry?.dispose();
    const material = mesh.material as Material | Material[] | undefined;
    if (Array.isArray(material)) material.forEach((m) => m.dispose());
    else material?.dispose?.();
  }
}
