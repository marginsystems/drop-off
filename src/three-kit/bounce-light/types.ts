export const BOUNCE_DEFAULTS = {
  sliceMs: 7,
  pageMetres: 20,
  innerCells: 10,
  dirInnerCells: 5,
  maxMemoryBytes: 4 * 1024 * 1024,
  heights: [0.5, 2.0, 4.5, 8.0] as readonly [number, number, number, number],
  topFade: [7.5, 13.5] as readonly [number, number],
  maxIrradiance: 10.0,
  softening: 2.5,
  pageThreshold: 0.005,
  multiVisDist: 14,
  emitterCell: 40,
  lineSamples: 3,
  rectSamplesU: 2,
  rectSamplesV: 2,
  ambientFloor: 0.14,
  bounceWrap: 0.52,
  lumaWeights: [0.2126, 0.7152, 0.0722] as readonly [number, number, number],
} as const;

export type BounceVec3 = readonly [number, number, number];
export type BounceColor = readonly [number, number, number];

export interface BounceBox {
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
  readonly minZ: number;
  readonly maxZ: number;
}

export interface BounceLightFacing {
  readonly normal: BounceVec3;
  readonly frontBias: number;
  readonly backCutoff?: number;
}

export interface PointBounceLight {
  readonly kind: 'point';
  readonly position: BounceVec3;
  readonly color: BounceColor;
  readonly power: number;
  readonly reach: number;
  readonly facing?: BounceLightFacing;
}

export interface LineBounceLight {
  readonly kind: 'line';
  readonly start: BounceVec3;
  readonly end: BounceVec3;
  readonly color: BounceColor;
  readonly power: number;
  readonly reach: number;
  readonly samples?: number;
  readonly facing?: BounceLightFacing;
}

export interface RectBounceLight {
  readonly kind: 'rect';
  readonly center: BounceVec3;
  readonly axisU: BounceVec3;
  readonly axisV: BounceVec3;
  readonly color: BounceColor;
  readonly power: number;
  readonly reach: number;
  readonly samplesU?: number;
  readonly samplesV?: number;
  readonly facing?: BounceLightFacing;
}

export type BounceLightSource = PointBounceLight | LineBounceLight | RectBounceLight;

export interface BouncePatch {
  readonly kind: 'floor' | 'wall';
  readonly position: BounceVec3;
  readonly normal: BounceVec3;
  readonly color: BounceColor;
  readonly incident: number;
  readonly area: number;
  readonly albedo: number;
  readonly reach: number;
}

export interface BounceBounds {
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
}

export interface BounceGroundGrid {
  readonly minX: number;
  readonly minZ: number;
  readonly spanX: number;
  readonly spanZ: number;
  readonly cols: number;
  readonly rows: number;
  readonly heights: Float32Array;
}

export interface AutoBounceOptions {
  readonly floorOutsets?: readonly number[];
  readonly floorLift?: number;
  readonly floorArea?: number;
  readonly floorAlbedo?: number;
  readonly wallBackOffset?: number;
  readonly wallDrop?: number;
  readonly wallArea?: number;
  readonly wallAlbedo?: number;
  readonly oppositeReach?: number;
  readonly oppositeMinDist?: number;
  readonly oppositeArea?: number;
  readonly pointWallReach?: number;
  readonly pointFloorArea?: number;
  readonly pointWallArea?: number;
  readonly bounceReach?: number;
  readonly softening?: number;
}

export interface BounceVolumeSettings {
  readonly bounds?: BounceBounds;
  readonly ground?: BounceGroundGrid;
  readonly pageMetres?: number;
  readonly innerCells?: number;
  readonly dirInnerCells?: number;
  readonly heights?: readonly [number, number, number, number];
  readonly topFade?: readonly [number, number];
  readonly maxMemoryBytes?: number;
  readonly maxIrradiance?: number;
  readonly softening?: number;
  readonly pageThreshold?: number;
  readonly multiVisDist?: number;
  readonly sliceMs?: number;
  readonly emitterCell?: number;
  readonly includeAutoBounce?: boolean;
  readonly autoBounce?: AutoBounceOptions;
}

export interface BounceScene {
  readonly lights: readonly BounceLightSource[];
  readonly blockers: readonly BounceBox[];
  readonly patches?: readonly BouncePatch[];
  readonly settings?: BounceVolumeSettings;
}

export interface BounceStats {
  readonly pageCount: number;
  readonly textureBytes: number;
  readonly bakeMs: number;
  readonly innerCells: number;
  readonly dirInnerCells: number;
  readonly lightCount: number;
  readonly patchCount: number;
}

export interface BounceVolumeData {
  readonly pageCols: number;
  readonly pageRows: number;
  readonly minPageX: number;
  readonly minPageZ: number;
  readonly atlasCols: number;
  readonly atlasRows: number;
  readonly innerCells: number;
  readonly dirInnerCells: number;
  readonly layerCount: number;
  readonly pageMetres: number;
  readonly maxIrradiance: number;
  readonly heights: readonly [number, number, number, number];
  readonly topFade: readonly [number, number];
  readonly irradianceData: Uint8Array;
  readonly directionData: Uint8Array;
  readonly pageData: Uint8Array;
  readonly ground: BounceGroundGrid | null;
  readonly stats: BounceStats;
}

export interface BounceSample {
  readonly irradiance: BounceVec3;
  readonly bounceShare: number;
  readonly direction: BounceVec3;
  readonly diffuse: BounceVec3;
}
