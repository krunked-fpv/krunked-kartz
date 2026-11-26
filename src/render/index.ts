// ============================================================================
// KRUNKED KARTZ — RENDER MODULE BARREL EXPORTS
// ============================================================================

export { GameRenderer } from './renderer.js';
export { ProceduralSkybox } from './skybox.js';
export {
  buildTrackScene,
  buildArenaScene,
  type SceneGeometryHandle,
} from './trackMesh.js';
export {
  KartSpriteManager,
  computeKartAngleSlice,
  createKartShaderMaterial,
  createNearestTextureFromAsset,
  inspectSpritesheetAsset,
  setKartMaterialCell,
  type SpriteTextureMeta,
} from './kartSprites.js';
export { VfxAndEntityPool } from './vfxPool.js';
export { CameraRig } from './cameraRig.js';
export { TrophyRoomScene } from './trophyScene.js';
