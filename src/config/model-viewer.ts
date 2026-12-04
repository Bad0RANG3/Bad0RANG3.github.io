/**
 * 模型查看器工具页的静态元数据。
 *
 * 这些数字来自实际导出结果，不是手写的估计值：
 *  - 原版几何取自 `assets/res/assets/player/cia_girl` 的 SkinnedMeshRenderer
 *    （网格 `uv2_huxi_player`，4,380 顶点 / 3,870 三角面 / 58 骨骼）。
 *  - HD 几何是同一网格做 2 级 seam-aware Loop 细分后的结果。
 *
 * 页面用它渲染侧栏信息与骨骼清单，脚本只从 DOM 的 data-* 读路径，不重复维护
 * 一份数值——两边对不上时页面会自相矛盾。
 */
export interface ModelStats {
  vertices: string;
  triangles: string;
  texture: string;
}

export const modelViewer = {
  name: '猫女特工',
  source: '4399 生死狙击',
  engine: 'Unity 2019.4.14f1',
  mesh: 'uv2_huxi_player',
  bones: 58,
  hd: { vertices: '40,167', triangles: '61,920', texture: '2048×2048' } satisfies ModelStats,
  original: { vertices: '4,380', triangles: '3,870', texture: '512×512' } satisfies ModelStats,
  variants: {
    a: { label: '黑色', asset: 'player/cia_girl' },
    b: { label: '白色', asset: 'player/cia_girl1' },
  },
} as const;

/** 骨骼按导出顺序排列（首个为 Bip01_Head，与 bundle 内的 bindpose 顺序一致）。 */
export const modelBones: readonly string[] = [
  'Bip01_Head',
  'Bip01_L_Calf',
  'Bip01_L_Clavicle',
  'Bip01_L_Finger0',
  'Bip01_L_Finger01',
  'Bip01_L_Finger1',
  'Bip01_L_Finger2',
  'Bip01_L_Finger11',
  'Bip01_L_Finger21',
  'Bip01_L_Foot',
  'Bip01_L_Forearm',
  'Bip01_L_Hand',
  'Bip01_L_Thigh',
  'Bip01_L_Toe0',
  'Bip01_L_UpperArm',
  'Bip01_Neck',
  'Bip01_Pelvis',
  'Bip01_R_Calf',
  'Bip01_R_Clavicle',
  'Bip01_R_Finger0',
  'Bip01_R_Finger01',
  'Bip01_R_Finger1',
  'Bip01_R_Finger2',
  'Bip01_R_Finger11',
  'Bip01_R_Finger21',
  'Bip01_R_Foot',
  'Bip01_R_Forearm',
  'Bip01_R_Hand',
  'Bip01_R_Thigh',
  'Bip01_R_Toe0',
  'Bip01_R_UpperArm',
  'Bip01_Spine',
  'Bip01_Spine1',
  'Bone021',
  'Bone020',
  'Bone019',
  'Bone018',
  'Bone017',
  'Bone016',
  'Bone015',
  'Bone014',
  'Bone013',
  'Bone012',
  'Bone011',
  'Bone010',
  'Bone009',
  'Bone008',
  'Bone007',
  'Bone006',
  'Bone005',
  'Bone004',
  'Bone003',
  'Bone002',
  'Bone001',
  'backAccessory',
  'bomb',
  'WeaponAnchor',
  'WeaponAnchor2',
].map((name) => name.trim()) as readonly string[];
