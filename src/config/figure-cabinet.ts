/**
 * 赛博手办柜的数据源。
 *
 * 一个「手办」= 一份 GLB + 一组展示参数。页面只读这份文件：侧栏铭牌、规格表、
 * 下载清单、动画按钮全部由它生成，脚本从 DOM 的 `data-figures` 读同一份 JSON，
 * 所以两边不会对不上。
 *
 * 数字都是实测值，不是估计：
 *  - `height` 是展示身高（世界单位，约等于米）。三份 GLB 已经在离线阶段归一化过
 *    （见 `tmp/ba/normalize.py`：LBS 逐顶点算出静止姿态的真实包围盒，再把缩放与
 *    位移烘进根节点 `Normalize`，同时写 `extras.cabinet`），所以浏览器里是 1:1
 *    摆放，这个值只用来算相机距离与展台尺寸。
 *  - `vertices` 按几何去重后统计：GLB 里一个网格会被多个材质拆成多个 primitive，
 *    直接相加会把公共顶点重复计数。
 */

export interface CabinetClip {
  /** GLB 里的动画名。 */
  id: string;
  label: string;
}

export interface CabinetStyle {
  id: string;
  label: string;
  albedo: string;
  normal: string;
}

export interface CabinetStats {
  vertices: string;
  triangles: string;
  bones: string;
  clips: string;
  materials: string;
  textures: string;
}

export interface CabinetFigure {
  id: string;
  /** 展柜编号。 */
  index: string;
  name: string;
  role: string;
  series: string;
  /** 铭牌上的拉丁文标签。 */
  shelf: string;
  grade: string;
  /** 展位主色，同时驱动暗色舞台轮廓光与深色主题强调色。 */
  accent: string;
  /** 同一个色的 `r, g, b` 三元组；CSS 里用 `rgba(var(--cab-accent-rgb), a)` 拼透明度。 */
  accentRgb: string;
  /** 浅色主题（白底）下的高对比度版本，保证文字与边框达到可读对比度。 */
  accentLight: string;
  accentLightRgb: string;
  glb: string;
  height: number;
  /** 归一化成品：脚底在 y=0、XZ 居中、Y-up，加载后 1:1 摆放。 */
  normalized: boolean;
  /**
   * 绕 Y 轴的朝向修正（度）。这三份 GLB 导出时都不朝 +Z：蔚蓝档案那两只是
   * 面朝 −X（要 +90° 才正对相机），生死狙击那只是标准 +Z（不用转）。
   * 摆正之后「正面」机位才是脸，自转也从正面开始。
   */
  yaw: number;
  /** 默认隐藏的道具节点名片段（车、展示台之类）。 */
  hideProps: string[];
  /**
   * 头部特写的取景覆盖（世界单位，米）：取景高度与竖直偏移。三只头的大小差得
   * 很远——蔚蓝档案那种大头的头围接近 0.5，生死狙击是写实比例只有 0.24——用同一
   * 个相对取景必然一只是大头照、另一只缩成一寸照。给了这组值就按它取景。
   */
  headFocus?: { span: number; lift: number };
  clips: CabinetClip[];
  styles: CabinetStyle[];
  stats: CabinetStats;
  downloads: { file: string; label: string; meta: string }[];
  source: string;
  sourceUrl: string;
  note: string;
}

export const cabinetFigures: readonly CabinetFigure[] = [
  {
    id: 'seia',
    index: '01',
    name: '百合园圣娅',
    role: 'Seia',
    series: '蔚蓝档案',
    shelf: 'BLUE ARCHIVE / TRINITY',
    grade: '3★ 神秘',
    accent: '#ffc7e2',
    accentRgb: '255, 199, 226',
    accentLight: '#b83276',
    accentLightRgb: '184, 50, 118',
    glb: '/models/blue-archive/seia.glb',
    height: 1.72,
    normalized: true,
    yaw: 90,
    hideProps: ['Book_Outline', 'Weapon001'],
    headFocus: { span: 1.05, lift: 0.24 },
    clips: [
      { id: 'Normal_Idle', label: '待机' },
      { id: 'Cafe_Idle', label: '咖啡厅' },
      { id: 'Public01', label: '主界面' },
      { id: 'Exs', label: 'EX 技能' },
      { id: 'Victory_Start', label: '胜利' },
    ],
    styles: [],
    stats: {
      vertices: '51,131',
      triangles: '53,992',
      bones: '138',
      clips: '36 → 5',
      materials: '18',
      textures: '17 内嵌',
    },
    downloads: [
      { file: '/models/blue-archive/seia.glb', label: '百合园圣娅 GLB', meta: '5.1 MB · 5 段动画' },
    ],
    source: 'bluearchive.wiki',
    sourceUrl: 'https://bluearchive.wiki/wiki/Models',
    note: '游戏里这只角色只有一万三千个三角面——手游按屏幕上的像素分配预算，端到端跑得动就行。手办柜是凑近了看的，所以把身体与头发细分了一级（原顶点一律不动，只在边上插点），面数翻到五万五；眼睛和嘴是带透明掩膜的贴片，保持原样，靠 polygonOffset 压在皮肤前面。36 段动画里保留待机、咖啡厅、主界面、EX 与胜利五段，其余战斗动作对手办柜没有意义。',
  },
  {
    id: 'seia-swim',
    index: '02',
    name: '百合园圣娅 · 泳装',
    role: 'Seia (Swimsuit)',
    series: '蔚蓝档案',
    shelf: 'BLUE ARCHIVE / TRINITY',
    grade: '3★ 泳装',
    accent: '#8fe6ff',
    accentRgb: '143, 230, 255',
    accentLight: '#0369a1',
    accentLightRgb: '3, 105, 161',
    glb: '/models/blue-archive/seia-swimsuit.glb',
    height: 1.72,
    normalized: true,
    yaw: 90,
    hideProps: ['Car', 'Mike'],
    headFocus: { span: 1.0, lift: 0.22 },
    clips: [
      { id: 'Normal_Idle', label: '待机' },
      { id: 'Cafe_Idle', label: '咖啡厅' },
      { id: 'Public', label: '主界面' },
      { id: 'Exs', label: 'EX 技能' },
      { id: 'Victory_Start', label: '胜利' },
    ],
    styles: [],
    stats: {
      vertices: '57,746',
      triangles: '63,456',
      bones: '105',
      clips: '34 → 5',
      materials: '18',
      textures: '15 内嵌',
    },
    downloads: [
      { file: '/models/blue-archive/seia-swimsuit.glb', label: '泳装 GLB', meta: '5.2 MB · 5 段动画' },
    ],
    source: 'bluearchive.wiki',
    sourceUrl: 'https://bluearchive.wiki/wiki/Models',
    note: '和 01 号同样的处理：身体与头发细分一级到六万三千面，眼睛、嘴唇这些掩膜贴片保持原始几何。这只手办自带一辆 7,592 面的车和一支麦克风，默认都收进底座（「显示 → 道具」可放回来）。它和 01 号共用同一套骨骼命名，所以两边切姿态时不会打架。',
  },
  {
    id: 'cia-girl-black',
    index: '03',
    name: '猫女特工 · 玄黑',
    role: 'CIA Girl (Black)',
    series: '生死狙击',
    shelf: 'SSJJ / 4399',
    grade: '玄黑配色',
    accent: '#c9b1ff',
    accentRgb: '201, 177, 255',
    accentLight: '#6d3fd1',
    accentLightRgb: '109, 63, 209',
    glb: '/media/cia-girl/geometry-hd.glb',
    height: 1.7,
    normalized: true,
    yaw: 0,
    hideProps: [],
    headFocus: { span: 0.46, lift: 0.05 },
    clips: [],
    styles: [
      {
        id: 'black',
        label: '玄黑',
        albedo: '/media/cia-girl/black-albedo-hd.webp',
        normal: '/media/cia-girl/black-normal-hd.webp',
      },
    ],
    stats: {
      vertices: '40,167',
      triangles: '61,920',
      bones: '58',
      clips: '静态展示',
      materials: '2',
      textures: '2048² 反照率 + 法线',
    },
    downloads: [
      { file: '/media/cia-girl/geometry-hd.glb', label: '猫女特工 HD 几何', meta: '61,920 面 · 3.5 MB' },
      { file: '/media/cia-girl/geometry-sd.glb', label: '原版几何', meta: '3,870 面 · 305 KB' },
      { file: '/media/cia-girl/black-albedo-hd.webp', label: '玄黑反照率', meta: '2048²' },
      { file: '/media/cia-girl/black-normal-hd.webp', label: '玄黑法线', meta: '1024²' },
    ],
    source: '游戏安装目录 AssetBundle',
    sourceUrl: 'https://github.com/Bad0RANG3',
    note: '几何与贴图来自游戏安装目录的 AssetBundle（player/cia_girl 玄黑款）；HD 版是同一网格做 2 轮 Loop 细分、贴图 4× 超分并派生法线的结果。',
  },
  {
    id: 'cia-girl-white',
    index: '04',
    name: '猫女特工 · 素白',
    role: 'CIA Girl (White)',
    series: '生死狙击',
    shelf: 'SSJJ / 4399',
    grade: '素白配色',
    accent: '#d6e4ff',
    accentRgb: '214, 228, 255',
    accentLight: '#3b5bdb',
    accentLightRgb: '59, 91, 219',
    glb: '/media/cia-girl/geometry-hd.glb',
    height: 1.7,
    normalized: true,
    yaw: 0,
    hideProps: [],
    headFocus: { span: 0.46, lift: 0.05 },
    clips: [],
    styles: [
      {
        id: 'white',
        label: '素白',
        albedo: '/media/cia-girl/white-albedo-hd.webp',
        normal: '/media/cia-girl/white-normal-hd.webp',
      },
    ],
    stats: {
      vertices: '40,167',
      triangles: '61,920',
      bones: '58',
      clips: '静态展示',
      materials: '2',
      textures: '2048² 反照率 + 法线',
    },
    downloads: [
      { file: '/media/cia-girl/geometry-hd.glb', label: '猫女特工 HD 几何', meta: '61,920 面 · 3.5 MB' },
      { file: '/media/cia-girl/geometry-sd.glb', label: '原版几何', meta: '3,870 面 · 305 KB' },
      { file: '/media/cia-girl/white-albedo-hd.webp', label: '素白反照率', meta: '2048²' },
      { file: '/media/cia-girl/white-normal-hd.webp', label: '素白法线', meta: '1024²' },
    ],
    source: '游戏安装目录 AssetBundle',
    sourceUrl: 'https://github.com/Bad0RANG3',
    note: '与 03 号共用同一份 2 轮 Loop 细分网格，贴图来自 AssetBundle 的素白款（player/cia_girl1），同样做了 4× 超分并派生法线。',
  },
] as const;

/** 六个预设机位，脚本按展示身高换算成实际距离。 */
export const cabinetViews: readonly { id: string; label: string }[] = [
  { id: 'front', label: '正面' },
  { id: 'back', label: '背面' },
  { id: 'left', label: '左侧' },
  { id: 'right', label: '右侧' },
  { id: 'head', label: '头部' },
  { id: 'full', label: '全身' },
] as const;
