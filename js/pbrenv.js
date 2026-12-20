// Lightweight procedural sky + sun + ground-bounce PBR environment map (IBL) via Three.js PMREMGenerator.
// Generated once at startup (~3 ms, zero external HDR downloads) so Blender PBR MeshStandardMaterials
// reflect bright sky, sun glints, and warm ground bounce at 60 fps on iPad.
import * as THREE from 'three';

export function createSkyEnvironment(renderer) {
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  const c = document.createElement('canvas');
  c.width = 256; c.height = 128;
  const g = c.getContext('2d');

  // Rich bright sky dome gradient + warm ground bounce
  const grad = g.createLinearGradient(0, 0, 0, 128);
  grad.addColorStop(0.00, '#2a78e8'); // deep vibrant azure zenith
  grad.addColorStop(0.32, '#78c8ff'); // bright upper sky
  grad.addColorStop(0.49, '#e8f7ff'); // luminous horizon band
  grad.addColorStop(0.52, '#c8e4b8'); // sunlit ground horizon bounce
  grad.addColorStop(0.75, '#5a944a'); // green meadow bounce
  grad.addColorStop(1.00, '#2c4a32'); // deep ground nadir
  g.fillStyle = grad;
  g.fillRect(0, 0, 256, 128);

  // Crisp bright sun specular reflection lobe aligned near upper-left-front
  const sun = g.createRadialGradient(84, 34, 2, 84, 34, 26);
  sun.addColorStop(0.0, 'rgba(255, 255, 245, 1.0)');
  sun.addColorStop(0.25, 'rgba(255, 248, 215, 0.92)');
  sun.addColorStop(0.6, 'rgba(255, 232, 175, 0.35)');
  sun.addColorStop(1.0, 'rgba(255, 232, 175, 0.0)');
  g.fillStyle = sun;
  g.fillRect(50, 4, 68, 60);

  // Soft studio rim highlight on opposite horizon so metallic bevels catch crisp edges
  const rim = g.createRadialGradient(204, 54, 4, 204, 54, 34);
  rim.addColorStop(0.0, 'rgba(210, 238, 255, 0.75)');
  rim.addColorStop(1.0, 'rgba(210, 238, 255, 0.0)');
  g.fillStyle = rim;
  g.fillRect(166, 18, 76, 72);

  const equirect = new THREE.CanvasTexture(c);
  equirect.mapping = THREE.EquirectangularReflectionMapping;
  equirect.colorSpace = THREE.SRGBColorSpace;
  const rt = pmrem.fromEquirectangular(equirect);
  equirect.dispose();
  pmrem.dispose();
  return rt.texture;
}
