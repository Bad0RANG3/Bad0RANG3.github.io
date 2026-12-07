// 赛博手办柜的浏览器端逻辑。
//
// 结构与 `ncm.ts` / `sushi.ts` 一致：所有绑定都发生在 `initCabinet()` 里，靠
// `astro:page-load` 在每次客户端导航后重新执行，`dataset.bound` 防止同一次导航
// 绑两遍。模块顶层只放纯缓存（three 的 kit、GLB 字节），不碰 DOM。
//
// 体积上的四个决定：
//  1. three.js 走动态 import。它是 ~670 kB 的渲染器，首页和文章页都用不到，
//     静态 import 会把它塞进每个访客的首次下载。
//  2. GLB 放在 `public/models/`，用普通 HTTP 请求取，不内联 base64：内联版本
//     无法流式解析、无法单独缓存，对站内页面是纯粹的负担。
//  3. 同一份 GLB 只下载一次（`bufferCache`），但按「展位」各解析一份场景。
//     整柜并排时同一只手办会同时出现在某个展位和柜墙上，共享一个 scene 会让两边
//     的位置互相打架，而 `SkeletonUtils.clone()` 又要多引一个 addon。2.4 MB 的
//     字节已经在内存里，多 parse 一次是最省事、最不容易出错的取舍。
//  4. 动画只保留五段。原始导出的 36 段战斗动作对手办柜没有意义，还占 5.3 MB。
//
// 三只手办的单位并不统一（生死狙击那套是厘米级、蔚蓝档案那套 1 单位≈1.3 米），
// 但三份 GLB 都已经在离线阶段归一化过：脚底 y=0、XZ 居中、Y-up、总高烘到
// `figure.height`（见 `tmp/ba/normalize.py`）。浏览器里因此是 1:1 摆放，只需要
// 按 `figure.yaw` 把正面转到 +Z——蔚蓝档案那两只是导出面朝 −X 的。
// 柜子里的比例与朝向因此一致。

import { isConstrainedConnection } from '../lib/network';

type ThreeKit = typeof import('./cabinet-three');
type Group = InstanceType<ThreeKit['Group']>;
type Object3D = import('three').Object3D;
type Texture = import('three').Texture;
type Mesh = InstanceType<ThreeKit['Mesh']>;
type Material = import('three').Material;
type MeshStandard = import('three').MeshStandardMaterial;
type LineBasicMaterial = InstanceType<ThreeKit['LineBasicMaterial']>;
type LineSegments = InstanceType<ThreeKit['LineSegments']>;
type SkeletonHelper = InstanceType<ThreeKit['SkeletonHelper']>;
type AnimationMixer = InstanceType<ThreeKit['AnimationMixer']>;
type AnimationAction = import('three').AnimationAction;
type AnimationClip = import('three').AnimationClip;

interface RendererKit {
  THREE: ThreeKit;
  GLTFLoader: ThreeKit['GLTFLoader'];
  OrbitControls: ThreeKit['OrbitControls'];
}

/** tree-shaking 后的 three 子集与两个 addon 合并为单个 chunk：一次请求，本次会话内永久复用。 */
let kitPromise: Promise<RendererKit> | undefined;
const loadKit = (): Promise<RendererKit> => {
  kitPromise ??= import('./cabinet-three').then((kit) => ({
    THREE: kit,
    GLTFLoader: kit.GLTFLoader,
    OrbitControls: kit.OrbitControls,
  }));
  return kitPromise;
};

/** 已下载的 GLB 原始字节，跨页面往返复用，省掉一次网络往返。 */
const bufferCache = new Map<string, Promise<ArrayBuffer>>();
const fetchGlb = (url: string): Promise<ArrayBuffer> => {
  let pending = bufferCache.get(url);
  if (!pending) {
    pending = fetch(url).then((response) => {
      if (!response.ok) throw new Error(`模型下载失败（HTTP ${response.status}）`);
      return response.arrayBuffer();
    });
    // 失败的不留在缓存里，否则这次会话就再也没有重试机会。
    pending.catch(() => bufferCache.delete(url));
    bufferCache.set(url, pending);
  }
  return pending;
};

// ---------- 数据形状：与 `src/config/figure-cabinet.ts` 一一对应 ----------

interface CabinetClip {
  id: string;
  label: string;
}

interface CabinetStyle {
  id: string;
  label: string;
  albedo: string;
  normal: string;
}

interface CabinetStats {
  vertices: string;
  triangles: string;
  bones: string;
  clips: string;
  materials: string;
  textures: string;
}

interface CabinetDownload {
  file: string;
  label: string;
  meta: string;
}

interface CabinetFigure {
  id: string;
  name: string;
  role: string;
  index: string;
  series: string;
  grade: string;
  accent: string;
  accentRgb: string;
  accentLight: string;
  accentLightRgb: string;
  glb: string;
  height: number;
  normalized: boolean;
  yaw: number;
  hideProps: string[];
  /** 头部特写的取景覆盖（世界单位）：只手办时的取景高度与竖直偏移。 */
  headFocus?: { span: number; lift: number };
  clips: CabinetClip[];
  styles: CabinetStyle[];
  stats: CabinetStats;
  downloads: CabinetDownload[];
  note: string;
}

/** 展台上的一次摆放：哪只手办、哪个展位、哪个配色、水平偏移多少。 */
interface CabinetSlotPlan {
  figure: CabinetFigure;
  slot: string;
  style: string;
  offset: number;
}

/** 一只已经解析、缩放、落位的手办。 */
interface CabinetInstance {
  key: string;
  figure: CabinetFigure;
  /** 展台空间里的枢轴：缩放、自转与水平摆放都挂在它身上。 */
  holder: Group;
  mixer: AnimationMixer;
  actions: Record<string, AnimationAction>;
  meshes: Mesh[];
  materials: MeshStandard[];
  props: Object3D[];
  textures: Texture[];
}

/**
 * 六个机位：方向向量（从目标指向相机）、距离倍率、竖直偏移（相对身高）。
 *
 * 方向是世界坐标，前提是「模型已经被 `yaw` 摆正、正面朝 +Z」——所以面向 +Z 站着
 * 的人，左手在 +X 一侧，看「左侧」就得把相机放在 +X。`head` 用 `span` 直接框住
 * 头部那一截（占身高的比例），不再沿用全身半径，否则相机会退到头顶上方俯拍。
 */
const VIEWS: Record<
  string,
  {
    dir: [number, number, number];
    zoom: number;
    lift: number;
    target: number;
    span?: number;
    focus?: 'head';
  }
> = {
  front: { dir: [0, 0.14, 1], zoom: 0.92, lift: 0, target: 0.5 },
  back: { dir: [0, 0.14, -1], zoom: 0.92, lift: 0, target: 0.5 },
  left: { dir: [1, 0.14, 0], zoom: 0.92, lift: 0, target: 0.5 },
  right: { dir: [-1, 0.14, 0], zoom: 0.92, lift: 0, target: 0.5 },
  // 特写锚在头骨上：三只手办身高不同、动画姿态也会俯仰，按身高比例硬算必然
  // 差半个头。`lift` 在这里是「相对头骨再往上多少米」，好把光环一起框进来。
  head: { dir: [0.05, 0.03, 1], zoom: 1, lift: 0.18, target: 0.6, span: 0.78, focus: 'head' },
  full: { dir: [0, 0.3, 1], zoom: 1.22, lift: -0.02, target: 0.5 },
};

/** 整柜并排时的间距（展示单位，约等于米）。 */
const SHELF_GAP = 1.42;
/** 并排双配色时的半个间距。 */
const TWIN_GAP = 0.66;

const initCabinet = () => {
  const stage = document.querySelector<HTMLElement>('#cab-stage');
  if (!stage) return;
  if (stage.dataset.bound === '1') return;
  stage.dataset.bound = '1';

  const body = document.querySelector<HTMLElement>('#cab-body');
  const rail = document.querySelector<HTMLElement>('#cab-rail');
  const loading = document.querySelector<HTMLElement>('#cab-loading');
  const loadingSpin = document.querySelector<HTMLElement>('#cab-spin');
  const loadingText = document.querySelector<HTMLElement>('#cab-loading-text');
  const badge = document.querySelector<HTMLElement>('#cab-badge');
  const axisBody = document.querySelector<HTMLElement>('#cab-axis-body');

  const plaqueIndex = document.querySelector<HTMLElement>('.cab-plaque-index');
  const plaqueGrade = document.querySelector<HTMLElement>('.cab-plaque-grade');
  const plaqueName = document.querySelector<HTMLElement>('.cab-plaque-name');
  const plaqueSub = document.querySelector<HTMLElement>('.cab-plaque-sub');

  const modeGroup = document.querySelector<HTMLElement>('#cab-mode');
  const modeLabel = document.querySelector<HTMLElement>('#cab-mode-group');
  const styleGroup = document.querySelector<HTMLElement>('#cab-style');
  const styleLabel = document.querySelector<HTMLElement>('#cab-style-group');
  const clipGroup = document.querySelector<HTMLElement>('#cab-clip');
  const clipLabel = document.querySelector<HTMLElement>('#cab-clip-group');
  const shaderGroup = document.querySelector<HTMLElement>('#cab-shader');
  const viewGroup = document.querySelector<HTMLElement>('#cab-view');
  const clipbar = document.querySelector<HTMLElement>('#cab-clipbar');
  const downloads = document.querySelector<HTMLElement>('#cab-downloads');
  const note = document.querySelector<HTMLElement>('#cab-note');

  const specVerts = document.querySelector<HTMLElement>('#cab-spec-verts');
  const specTris = document.querySelector<HTMLElement>('#cab-spec-tris');
  const specBones = document.querySelector<HTMLElement>('#cab-spec-bones');
  const specClips = document.querySelector<HTMLElement>('#cab-spec-clips');
  const specMats = document.querySelector<HTMLElement>('#cab-spec-mats');
  const specTex = document.querySelector<HTMLElement>('#cab-spec-tex');

  const optTurn = document.querySelector<HTMLInputElement>('#cab-opt-turn');
  const optPedestal = document.querySelector<HTMLInputElement>('#cab-opt-pedestal');
  const optAtlas = document.querySelector<HTMLInputElement>('#cab-opt-atlas');
  const optBones = document.querySelector<HTMLInputElement>('#cab-opt-bones');
  const optWire = document.querySelector<HTMLInputElement>('#cab-opt-wire');
  const optProps = document.querySelector<HTMLInputElement>('#cab-opt-props');
  const optPropsRow = document.querySelector<HTMLElement>('#cab-opt-props-row');

  if (!rail || !loading || !loadingText || !clipGroup || !viewGroup || !styleGroup) return;

  // ---------- 读配置 ----------
  let figures: CabinetFigure[];
  try {
    figures = JSON.parse(stage.dataset.figures || '[]') as CabinetFigure[];
  } catch {
    loading.hidden = false;
    loadingText.textContent = '手办柜数据没有解析成功，刷新页面试试。';
    return;
  }
  if (!figures.length) {
    loading.hidden = false;
    loadingText.textContent = '手办柜还是空的。';
    return;
  }

  const byId = (id: string): CabinetFigure | undefined => figures.find((item) => item.id === id);
  const firstFigure = figures[0];

  // ---------- 会话状态 ----------
  const firstId = stage.dataset.first || firstFigure.id;
  /** 展位：某只手办的 id，或 `all`（整柜并排）。 */
  let mode = firstId;
  /** 记录最近一次选中的单只手办，从「整柜」切回「单只」时回到它。 */
  let lastFigureId = firstId;
  let styleId = 'black';
  let clipId = '';
  let shaderMode: 'cel' | 'pbr' | 'holo' = 'cel';
  let viewName = 'front';
  let autoRotate = optTurn ? optTurn.checked : true;
  let activateToken = 0;

  let disposed = false;
  let teardown: (() => void) | undefined;

  const announce = (text: string, spinning = true) => {
    loadingText.textContent = text;
    if (loadingSpin) loadingSpin.hidden = !spinning;
  };

  const start = async () => {
    // 与渲染器 chunk 并行预取首只手办的 GLB，消除「下完 three 再下 5 MB 模型」的串行瀑布。
    const initialFigure = byId(mode) ?? firstFigure;
    void fetchGlb(initialFigure.glb).catch(() => {});

    let kit: RendererKit;
    try {
      announce('正在载入渲染器…');
      kit = await loadKit();
    } catch {
      loading.hidden = false;
      announce('渲染器没能载入，请检查网络后刷新页面。', false);
      return;
    }
    if (disposed) return;

    const { THREE, GLTFLoader, OrbitControls } = kit;

    // ---------- 基础三件套 ----------
    const startWidth = Math.max(stage.clientWidth, 1);
    const startHeight = Math.max(stage.clientHeight, 1);

    // alpha 打开：展台的暖色径向光晕由 CSS 画在画布底下，画布自己不需要刷底色。
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(startWidth, startHeight);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    renderer.setClearColor(0x000000, 0);
    const canvas = renderer.domElement;
    stage.insertBefore(canvas, stage.firstChild);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(32, startWidth / startHeight, 0.01, 200);
    camera.position.set(0, 1.1, 4.2);

    // 程序化棚拍环境贴图（软箱反射）：不下载任何 HDR 文件，在本地几毫秒内烘焙完毕，
    // 给 PBR 材质（猫女战衣、头发高光、饰品）提供细腻的棚拍反射，告别干瘪塑料感。
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envScene = new THREE.Scene();
    envScene.background = new THREE.Color(0x0c1018);
    const softboxGeo = new THREE.PlaneGeometry(6, 6);
    const softboxes: { pos: [number, number, number]; look: [number, number, number]; color: number; scale: [number, number] }[] = [
      { pos: [4.5, 4.2, 4.0], look: [0, 1, 0], color: 0xfff4e8, scale: [1.1, 1.2] },
      { pos: [-5.0, 2.2, 3.0], look: [0, 1, 0], color: 0xcce0ff, scale: [1.2, 0.9] },
      { pos: [0, 6.2, 0.4], look: [0, 0, 0], color: 0xeaf2ff, scale: [1.3, 0.7] },
      { pos: [0, 2.4, -5.2], look: [0, 1, 0], color: 0xd8c8ff, scale: [1.5, 0.8] },
    ];
    const envMats: Material[] = [];
    softboxes.forEach((box) => {
      const mat = new THREE.MeshBasicMaterial({ color: box.color, side: THREE.DoubleSide });
      envMats.push(mat);
      const panel = new THREE.Mesh(softboxGeo, mat);
      panel.position.set(box.pos[0], box.pos[1], box.pos[2]);
      panel.scale.set(box.scale[0], box.scale[1], 1);
      panel.lookAt(box.look[0], box.look[1], box.look[2]);
      envScene.add(panel);
    });
    const envRT = pmrem.fromScene(envScene, 0.04);
    scene.environment = envRT.texture;
    softboxGeo.dispose();
    envMats.forEach((mat) => mat.dispose());
    pmrem.dispose();

    // 共享自定义着色器 Uniform：每帧更新时间、相机空间主光方向与当前展位主色。
    const shaderUniforms = {
      uCabTime: { value: 0 },
      uCabMode: { value: 0 },
      uCabRimColor: { value: new THREE.Color(firstFigure.accent) },
      uCabKeyDir: { value: new THREE.Vector3(0.45, 0.72, 0.53).normalize() },
    };
    const keyWorldDir = new THREE.Vector3(2.2, 3.4, 2.6).normalize();
    const viewNormalMatrix = new THREE.Matrix3();

    const controls = new OrbitControls(camera, canvas);
    controls.target.set(0, 0.9, 0);
    controls.enableDamping = true;
    controls.dampingFactor = 0.075;
    controls.minDistance = 0.16;
    controls.maxDistance = 26;
    controls.zoomSpeed = 0.9;
    controls.update();

    // 三点布光：暖主光压在右前上方，冷补光从左侧兜底，轮廓光用展位主色从背后描边。
    const keyLight = new THREE.DirectionalLight(0xfff2e2, 2.25);
    keyLight.position.set(2.2, 3.4, 2.6);
    const fillLight = new THREE.DirectionalLight(0xdfe8ff, 0.55);
    fillLight.position.set(-2.9, 1.2, 1.8);
    const rimLight = new THREE.DirectionalLight(0xffcfe4, 2.2);
    rimLight.position.set(-0.6, 2.1, -3.0);
    const ambient = new THREE.HemisphereLight(0xc6cde0, 0x161c28, 0.68);
    // 贴脸补光：跟着相机走的一盏弱暖光，把正面五官与腮红点亮。
    const faceLight = new THREE.DirectionalLight(0xffe8dc, 0.52);
    scene.add(keyLight, fillLight, rimLight, ambient, faceLight);

    const grid = new THREE.GridHelper(14, 56, 0x2a3546, 0x161d27);
    const gridMaterial = grid.material as LineBasicMaterial;
    gridMaterial.transparent = true;
    gridMaterial.opacity = 0.36;
    scene.add(grid);

    // 自定义 GLSL 赛博展台底座：旋转能量环、刻度弧线、中心接触暗影与展位主色辉光。
    const pedestalMaterial = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      uniforms: {
        uTime: shaderUniforms.uCabTime,
        uAccent: shaderUniforms.uCabRimColor,
      },
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform vec3 uAccent;
        varying vec2 vUv;
        void main() {
          vec2 p = vUv * 2.0 - 1.0;
          float r = length(p);
          if (r > 1.0) discard;
          float angle = atan(p.y, p.x);

          // 深色拉丝底座 + 中心柔和接触阴影
          vec3 baseCol = mix(vec3(0.035, 0.048, 0.075), vec3(0.085, 0.115, 0.17), smoothstep(0.18, 0.92, r));
          float contactShadow = smoothstep(0.05, 0.58, r);
          baseCol *= mix(0.45, 1.0, contactShadow);

          // 外圈能量环 + 旋转虚线刻度 + 内圈细环
          float outerRing = smoothstep(0.018, 0.0, abs(r - 0.965));
          float midRing = smoothstep(0.012, 0.0, abs(r - 0.80));
          float ticks = smoothstep(0.024, 0.0, abs(r - 0.88)) * step(0.35, sin(angle * 24.0 - uTime * 0.55));
          float arc = smoothstep(0.016, 0.0, abs(r - 0.64)) * smoothstep(-0.2, 0.6, sin(angle * 2.0 + uTime * 0.85));

          // 柔和脉冲光晕
          float pulse = 0.82 + 0.18 * sin(uTime * 1.8);
          float ringDist = (r - 0.96) * 14.0;
          float glow = exp(-ringDist * ringDist) * 0.42 * pulse
                     + exp(-r * r * 5.2) * 0.14 * pulse;

          vec3 col = baseCol
            + uAccent * (outerRing * 0.95 + midRing * 0.28 + ticks * 0.45 + arc * 0.35 + glow);
          float alpha = smoothstep(1.0, 0.955, r) * 0.88;
          gl_FragColor = vec4(col, alpha);
        }
      `,
    });
    const disc = new THREE.Mesh(new THREE.PlaneGeometry(2.15, 2.15).rotateX(-Math.PI / 2), pedestalMaterial);
    disc.position.y = 0.002;
    scene.add(disc);

    // 自定义 GLSL 顶部柔光聚光锥：菲涅尔边缘柔化 + 纵向淡出，无生硬几何边。
    const beamMaterial = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      uniforms: {
        uTime: shaderUniforms.uCabTime,
        uAccent: shaderUniforms.uCabRimColor,
      },
      vertexShader: `
        varying vec2 vUv;
        varying vec3 vViewNormal;
        varying vec3 vViewDir;
        void main() {
          vUv = uv;
          vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
          vViewNormal = normalize(normalMatrix * normal);
          vViewDir = normalize(-mvPos.xyz);
          gl_Position = projectionMatrix * mvPos;
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform vec3 uAccent;
        varying vec2 vUv;
        varying vec3 vViewNormal;
        varying vec3 vViewDir;
        void main() {
          float edge = pow(abs(dot(normalize(vViewNormal), normalize(vViewDir))), 2.1);
          float vFade = smoothstep(0.0, 0.38, vUv.y) * smoothstep(1.0, 0.55, vUv.y);
          float shimmer = 0.92 + 0.08 * sin(uTime * 1.2 + vUv.y * 4.0);
          float alpha = edge * vFade * 0.11 * shimmer;
          vec3 col = mix(vec3(0.75, 0.86, 1.0), uAccent, 0.62);
          gl_FragColor = vec4(col * alpha, alpha);
        }
      `,
    });
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 1.08, 3.2, 48, 1, true), beamMaterial);
    beam.position.y = 1.6;
    scene.add(beam);

    // ---------- 贴图 ----------
    const textureCache = new Map<string, Texture>();
    const textureLoader = new THREE.TextureLoader();

    const loadTexture = (url: string, isColor: boolean): Promise<Texture | null> => {
      if (!url) return Promise.resolve(null);
      const cached = textureCache.get(url);
      if (cached) return Promise.resolve(cached);
      return new Promise((resolve) => {
        textureLoader.load(
          url,
          (texture) => {
            // glTF 的 UV 原点在左上角，贴图不能再翻一次。
            texture.flipY = false;
            texture.wrapS = THREE.RepeatWrapping;
            texture.wrapT = THREE.RepeatWrapping;
            texture.minFilter = THREE.LinearMipmapLinearFilter;
            if (isColor) texture.colorSpace = THREE.SRGBColorSpace;
            texture.anisotropy = renderer.capabilities.getMaxAnisotropy();
            texture.needsUpdate = true;
            textureCache.set(url, texture);
            resolve(texture);
          },
          undefined,
          () => resolve(null),
        );
      });
    };

    // ---------- 解析与实例 ----------
    const instances: Record<string, CabinetInstance> = {};
    const inflight: Record<string, Promise<CabinetInstance | null>> = {};
    let activeInstances: CabinetInstance[] = [];
    let wireframes: LineSegments[] = [];
    let wireBuilt = false;
    let skeletonHelper: SkeletonHelper | null = null;
    const gltfLoader = new GLTFLoader();

    interface ParsedGlb {
      scene: Group;
      animations: AnimationClip[];
    }

    const parseGlb = (buffer: ArrayBuffer) => new Promise<ParsedGlb>((resolve, reject) => {
      gltfLoader.parse(
        buffer,
        '',
        (gltf) => resolve({ scene: gltf.scene, animations: gltf.animations || [] }),
        reject,
      );
    });

    /**
     * 面部表情是十张同位置的口型贴图，全部可见会闪。按名称排序只留一张：
     * 导出器按 Mouth_200 / 201 / 202 … 命名，取第一张就是默认表情。
     */
    const keepOneMouth = (root: Group) => {
      const mouths: Object3D[] = [];
      root.traverse((object) => {
        if (/^Mouth_/.test(object.name)) mouths.push(object);
      });
      mouths.sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0));
      mouths.forEach((mouth, index) => {
        mouth.visible = index === 0;
      });
    };

    const keyOfPlan = (plan: CabinetSlotPlan) => `${plan.figure.id}@${plan.slot}@${plan.style || '-'}`;

    const styleFor = (figure: CabinetFigure, slot: string): string => {
      if (!figure.styles.length) return '';
      if (figure.styles.length === 1) return figure.styles[0].id;
      if (slot === 'twin') return figure.styles[1].id;
      if (styleId === 'both') return figure.styles[0].id;
      return figure.styles.some((item) => item.id === styleId) ? styleId : figure.styles[0].id;
    };

    /**
     * 量包围盒。必须是「蒙皮后」的盒子：`Box3.setFromObject` 只看几何体在绑定
     * 空间的顶点，蔚蓝档案那套导出的骨骼矩阵带十几倍缩放，按绑定空间量出来身高
     * 1.34 单位、实际渲染却有十几米——相机会直接钻进模型内部。`SkinnedMesh`
     * 自带 `computeBoundingBox()`，逐个顶点走一遍骨骼变换，量的才是屏幕上看到的。
     *
     * 注意：这个盒子只用来算相机取景与展台尺寸，**不再拿来缩放模型**。三份 GLB
     * 都已经在离线阶段归一化（脚底 y=0、XZ 居中、身高按 `figure.height` 烘死），
     * 这里再乘一次缩放就会把蒙皮又拉歪。
     */
    const measure = (root: Object3D) => {
      root.updateMatrixWorld(true);
      const box = new THREE.Box3();
      const piece = new THREE.Box3();
      const walk = (object: Object3D) => {
        /**
         * 跳过藏起来的节点，并且**在不可见的父节点处就停下**——`traverse` 会照走
         * 隐藏子树，书/车/麦克风这些道具仍会被算进盒子。蔚蓝档案那只的书整块在
         * 脚底以下，混进来会让身高从 1.72 虚报成 2.02，取景目标点随之下移，
         * 「头部」机位就怼到大腿上。
         */
        if (!object.visible) return;
        if (object.userData.cabinetProp) return;
        const mesh = object as Mesh;
        if (mesh.isMesh) {
          const skinned = mesh as unknown as {
            isSkinnedMesh?: boolean;
            computeBoundingBox?: () => void;
            boundingBox?: InstanceType<ThreeKit['Box3']> | null;
          };
          if (skinned.isSkinnedMesh && typeof skinned.computeBoundingBox === 'function') {
            skinned.computeBoundingBox();
            const local = skinned.boundingBox;
            if (local && !local.isEmpty()) box.union(piece.copy(local).applyMatrix4(mesh.matrixWorld));
          } else if (mesh.geometry) {
            mesh.geometry.computeBoundingBox();
            const local = mesh.geometry.boundingBox;
            if (local) box.union(piece.copy(local).applyMatrix4(mesh.matrixWorld));
          }
        }
        object.children.forEach(walk);
      };
      walk(root);
      return box;
    };

    /** 归一化标记：`normalize.py` 烘进根节点的 `extras.cabinet`，GLTFLoader 映射到 userData。 */
    const normalizationOf = (root: Object3D) => {
      let mark: { normalized?: boolean; height?: number } | null = null;
      root.traverse((object) => {
        const cabinet = (object.userData as { cabinet?: { normalized?: boolean; rawHeight?: number } }).cabinet;
        if (cabinet && cabinet.normalized) mark = cabinet;
      });
      return mark;
    };

    const buildInstance = async (plan: CabinetSlotPlan): Promise<CabinetInstance | null> => {
      const figure = plan.figure;
      const buffer = await fetchGlb(figure.glb);
      if (disposed) return null;
      const parsed = await parseGlb(buffer);
      if (disposed) return null;

      keepOneMouth(parsed.scene);

      // 外置贴图只有生死狙击那只（黑白两套 webp），蔚蓝档案的贴图内嵌在 GLB 里。
      const style = figure.styles.find((item) => item.id === plan.style) ?? null;
      const localTextures: Texture[] = [];
      let albedo: Texture | null = null;
      let normalMap: Texture | null = null;
      if (style) {
        [albedo, normalMap] = await Promise.all([
          loadTexture(style.albedo, true),
          loadTexture(style.normal, false),
        ]);
        if (albedo) localTextures.push(albedo);
        if (normalMap) localTextures.push(normalMap);
      }
      if (disposed) return null;

      const meshes: Mesh[] = [];
      const materials: MeshStandard[] = [];
      const props: Object3D[] = [];

      parsed.scene.traverse((object) => {
        const mesh = object as Mesh;
        if (mesh.isMesh) {
          meshes.push(mesh);
          const list = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
          list.forEach((material) => {
            const standard = material as MeshStandard;
            if (standard && materials.indexOf(standard) < 0) materials.push(standard);
          });
          // 蒙皮网格的包围盒在骨骼动画里会失效，交给场景级裁剪。
          mesh.frustumCulled = false;
        }
        if (figure.hideProps.length && object.name) {
          if (figure.hideProps.some((fragment) => object.name.indexOf(fragment) >= 0)) {
            // 打上标记：量取景盒子时永远跳过，哪怕访客把「道具」开关打开了，
            // 相机也不会因为一把车/一本书突然改变取景高度。
            object.userData.cabinetProp = true;
            props.push(object);
          }
        }
      });

      /**
       * 光环的法线全是 (0,0,0)：导出器给它写了一条零向量 NORMAL 属性，三盏方向光
       * 点乘零向量得到的就是纯黑，屏幕上因此是一道黑叉。这里补算法线；跨过这一步
       * 之后剩下的亮度交给自发光（见下），薄片才不会从背面看是一块暗板。
       */
      meshes.forEach((mesh) => {
        if (!mesh.geometry) return;
        const normal = mesh.geometry.getAttribute('normal');
        if (!normal) {
          mesh.geometry.computeVertexNormals();
          return;
        }
        let flat = true;
        for (let i = 0; i < normal.count && flat; i += 1) {
          if (normal.getX(i) || normal.getY(i) || normal.getZ(i)) flat = false;
        }
        if (flat) mesh.geometry.computeVertexNormals();
      });

      materials.forEach((standard) => {
        if (!standard.isMeshStandardMaterial) return;
        const isAnime = !style;
        const isFace = /face|eyebrow|skull|eye/i.test(standard.name);
        const isHalo = /halo/i.test(standard.name);
        standard.side = THREE.DoubleSide;
        standard.metalness = style ? 0.12 : 0;
        standard.roughness = style ? 0.48 : 0.76;
        standard.envMapIntensity = style ? 0.95 : 0.45;
        if (style) {
          standard.alphaTest = 0.35;
          standard.map = albedo;
          standard.normalMap = normalMap;
          if (normalMap) standard.normalScale.set(1, 1);
          standard.color.set(0xffffff);
        }
        // 「反照率贴图」开关要能来回切，所以原始贴图先记在材质上。
        standard.userData.styleMap = style ? albedo : standard.userData.styleMap ?? standard.map ?? null;
        standard.userData.styleNormal = style ? normalMap : standard.userData.styleNormal ?? null;
        if (isFace) {
          standard.roughness = 1;
          standard.metalness = 0;
          standard.envMapIntensity = 0.15;
        }
        if (isHalo) {
          standard.emissive.set(0xffffff);
          standard.emissiveMap = standard.map;
          standard.emissiveIntensity = 1.15;
          standard.roughness = 0.45;
          standard.userData.halo = true;
        }
        if (standard.alphaTest > 0 || standard.transparent) {
          standard.polygonOffset = true;
          standard.polygonOffsetFactor = -2;
          standard.polygonOffsetUnits = -2;
        }

        // 注入自定义角色 GLSL 着色器：保留蒙皮/法线贴图/透明裁切，支持
        // 赛博卡通（暖色阴影 + 菲涅尔轮廓光 + 发丝高光带）、写实棚拍与全息扫描三种模式。
        const cacheKey = `cab-v1-${isAnime ? 'a' : 'r'}-${isFace ? 'f' : 'b'}-${isHalo ? 'h' : 'n'}`;
        standard.customProgramCacheKey = () => cacheKey;
        standard.onBeforeCompile = (shader) => {
          shader.uniforms.uCabTime = shaderUniforms.uCabTime;
          shader.uniforms.uCabMode = shaderUniforms.uCabMode;
          shader.uniforms.uCabRimColor = shaderUniforms.uCabRimColor;
          shader.uniforms.uCabKeyDir = shaderUniforms.uCabKeyDir;
          shader.uniforms.uCabIsAnime = { value: isAnime ? 1.0 : 0.0 };
          shader.uniforms.uCabIsFace = { value: isFace ? 1.0 : 0.0 };
          shader.uniforms.uCabIsHalo = { value: isHalo ? 1.0 : 0.0 };

          shader.vertexShader = shader.vertexShader
            .replace(
              '#include <common>',
              '#include <common>\nvarying vec3 vCabWorldPos;',
            )
            .replace(
              '#include <project_vertex>',
              '#include <project_vertex>\nvCabWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;',
            );

          shader.fragmentShader = shader.fragmentShader
            .replace(
              '#include <common>',
              `#include <common>
uniform float uCabTime;
uniform float uCabMode;
uniform vec3 uCabRimColor;
uniform vec3 uCabKeyDir;
uniform float uCabIsAnime;
uniform float uCabIsFace;
uniform float uCabIsHalo;
varying vec3 vCabWorldPos;`,
            )
            .replace(
              '#include <opaque_fragment>',
              `{
  vec3 cabN = normalize(normal);
  vec3 cabV = normalize(geometryViewDir);
  float cabNdotV = clamp(dot(cabN, cabV), 0.0, 1.0);
  float cabInvV = 1.0 - cabNdotV;

  if (uCabMode < 0.5) {
    // 0: 赛博卡通（二次元模型走暖阴影赛璐珞 + 轮廓光；写实模型保留棚拍质感 + 轮廓光）
    float cabNdotL = dot(cabN, uCabKeyDir);
    if (uCabIsAnime > 0.5 && uCabIsHalo < 0.5) {
      float celRamp = uCabIsFace > 0.5
        ? smoothstep(-0.46, 0.16, cabNdotL)
        : smoothstep(-0.18, 0.22, cabNdotL);
      vec3 shadowTint = uCabIsFace > 0.5
        ? diffuseColor.rgb * vec3(0.93, 0.85, 0.90)
        : diffuseColor.rgb * vec3(0.75, 0.69, 0.84);
      vec3 litCol = diffuseColor.rgb * vec3(1.06, 1.04, 1.02);
      vec3 celBase = mix(shadowTint, litCol, celRamp);

      vec3 cabH = normalize(uCabKeyDir + cabV);
      float hairSpec = smoothstep(0.90, 0.96, max(dot(cabN, cabH), 0.0)) * (1.0 - uCabIsFace) * 0.22;
      float cabFresnel = cabInvV * cabInvV * cabInvV;
      float rimWeight = uCabIsFace > 0.5 ? 0.18 : 0.52;
      vec3 rimGlow = uCabRimColor * cabFresnel * smoothstep(-0.25, 0.65, cabNdotL * 0.5 + 0.5) * rimWeight;

      outgoingLight = mix(outgoingLight, celBase + vec3(hairSpec) + rimGlow + totalEmissiveRadiance, 0.88);
    } else if (uCabIsHalo < 0.5) {
      float rimMask = smoothstep(-0.2, 0.7, cabNdotL * 0.5 + 0.5);
      outgoingLight += uCabRimColor * pow(cabInvV, 3.2) * rimMask * 0.36;
    }
  } else if (uCabMode < 1.5) {
    // 1: 写实棚拍（纯 PBR + 极轻轮廓分离）
    if (uCabIsHalo < 0.5) {
      float cabInvV2 = cabInvV * cabInvV;
      outgoingLight += uCabRimColor * (cabInvV2 * cabInvV2) * 0.16;
    }
  } else {
    // 2: 全息投影（扫描线 + 上升光波 + 强菲涅尔辉光）
    float lum = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
    float scan = 0.82 + 0.18 * sin(vCabWorldPos.y * 120.0 - uCabTime * 5.5);
    float sweep = 1.0 - smoothstep(0.0, 0.08, abs(fract(vCabWorldPos.y * 0.42 - uCabTime * 0.25) - 0.5));
    float holoEdge = pow(cabInvV, 1.85);
    vec3 holoTone = mix(vec3(0.18, 0.82, 1.0), uCabRimColor, 0.45);
    vec3 holoCol = holoTone * (0.28 + lum * 0.72 + holoEdge * 1.45 + sweep * 0.65) * scan;
    outgoingLight = mix(holoCol, holoCol + totalEmissiveRadiance * 0.6, uCabIsHalo);
  }
}
#include <opaque_fragment>`,
            );
        };
        standard.needsUpdate = true;
      });

      const holder = new THREE.Group();
      holder.name = `cab-${figure.id}-${plan.slot}`;
      const align = new THREE.Group();
      // 三份 GLB 的正面都不朝 +Z（蔚蓝档案那两只见 `yaw: 90`）。修正放在 align 上，
      // holder 的 rotation.y 留给自转，两个轴互不干扰。
      align.rotation.y = (figure.yaw * Math.PI) / 180;
      align.add(parsed.scene);
      holder.add(align);

      // 量身高之前先把道具收起来：泳装那只车有 7,592 面、比人还宽，
      // 量进去会把整个人压成半截。
      const propState = props.map((node) => node.visible);
      props.forEach((node) => {
        node.visible = false;
      });

      // 归一化已经烘进 GLB（Normalize 根节点 + extras.cabinet）。这种情况下
      // 直接 1:1 摆放；只有没带标记的旧资产才退回「现场量、现场缩」。
      const normalization = normalizationOf(parsed.scene);
      if (normalization || figure.normalized) {
        align.position.set(0, 0, 0);
        holder.scale.setScalar(1);
      } else {
        const box = measure(holder);
        const size = new THREE.Vector3();
        box.getSize(size);
        const height = Math.max(size.y, 0.0001);
        const center = new THREE.Vector3();
        box.getCenter(center);
        align.position.set(-center.x, -box.min.y, -center.z);
        holder.scale.setScalar(figure.height / height);
      }

      props.forEach((node, index) => {
        node.visible = propState[index];
      });

      // 动画：只给 GLB 里真的存在的 clip 建 action，配置里多写也不会炸。
      const mixer = new THREE.AnimationMixer(parsed.scene);
      const actions: Record<string, AnimationAction> = {};
      parsed.animations.forEach((clip) => {
        actions[clip.name] = mixer.clipAction(clip);
      });

      holder.visible = false;
      scene.add(holder);

      const instance: CabinetInstance = {
        key: keyOfPlan(plan),
        figure,
        holder,
        mixer,
        actions,
        meshes,
        materials,
        props,
        textures: localTextures,
      };
      instances[instance.key] = instance;
      return instance;
    };

    const ensureInstance = (plan: CabinetSlotPlan): Promise<CabinetInstance | null> => {
      const key = keyOfPlan(plan);
      const existing = instances[key];
      if (existing) return Promise.resolve(existing);
      if (!inflight[key]) {
        inflight[key] = buildInstance(plan).then((instance) => {
          delete inflight[key];
          return instance;
        });
      }
      return inflight[key];
    };

    // ---------- 当前摆放方案 ----------
    const currentPlan = (): CabinetSlotPlan[] => {
      if (mode === 'all') {
        return figures.map((figure, index) => ({
          figure,
          slot: 'shelf',
          style: styleFor(figure, 'shelf'),
          offset: (index - (figures.length - 1) / 2) * SHELF_GAP,
        }));
      }
      const figure = byId(mode) ?? firstFigure;
      if (figure.styles.length > 1 && styleId === 'both') {
        return [
          { figure, slot: 'twin', style: figure.styles[1].id, offset: TWIN_GAP },
          { figure, slot: 'solo', style: figure.styles[0].id, offset: -TWIN_GAP },
        ];
      }
      return [{ figure, slot: 'solo', style: styleFor(figure, 'solo'), offset: 0 }];
    };

    // ---------- 动画播放 ----------
    const applyClip = (instance: CabinetInstance, wanted: string) => {
      const target = instance.actions[wanted];
      if (!target) return;
      Object.keys(instance.actions).forEach((name) => {
        if (name !== wanted) instance.actions[name].stop();
      });
      target.reset();
      target.setLoop(THREE.LoopRepeat, Infinity);
      target.enabled = true;
      target.play();
      instance.mixer.setTime(0);
    };

    const playFor = (instance: CabinetInstance) => {
      const wanted = instance.figure.clips.some((clip) => clip.id === clipId)
        ? clipId
        : instance.figure.clips[0]?.id ?? '';
      if (wanted) applyClip(instance, wanted);
    };

    // ---------- 布局 ----------
    const frameCenter = new THREE.Vector3(0, 0.9, 0);
    const headPoint = new THREE.Vector3(0, 1.6, 0);
    let headFound = false;
    /** 展台上只有一只时记下它，特写机位才敢用它自己的取景尺寸。 */
    let headFocus: { span: number; lift: number } | null = null;
    let frameRadius = 1;
    let frameHeight = 1.7;

    const layout = (plan: CabinetSlotPlan[]) => {
      const keep: Record<string, boolean> = {};
      const nextActive: CabinetInstance[] = [];
      plan.forEach((item) => {
        const key = keyOfPlan(item);
        keep[key] = true;
        const instance = instances[key];
        if (!instance) return;
        instance.holder.visible = true;
        instance.holder.position.set(item.offset, 0, 0);
        playFor(instance);
        nextActive.push(instance);
      });
      activeInstances = nextActive;
      Object.keys(instances).forEach((key) => {
        if (!keep[key]) instances[key].holder.visible = false;
      });

      scene.updateMatrixWorld(true);

      const box = new THREE.Box3();
      Object.keys(instances).forEach((key) => {
        const instance = instances[key];
        if (!instance.holder.visible) return;
        box.union(measure(instance.holder));
      });

      const size = new THREE.Vector3();
      box.getSize(size);
      box.getCenter(frameCenter);
      frameHeight = Math.max(size.y, 0.5);
      frameRadius = Math.max(size.length() / 2, 0.32);

      const pedestal = Math.max(size.x * 0.62, 0.45);
      disc.scale.setScalar(pedestal);
      beam.scale.set(pedestal, Math.max(frameHeight / 1.7, 0.85), pedestal);
      beam.position.y = 1.6 * Math.max(frameHeight / 1.7, 0.85);

      /**
       * 特写锚点：把所有可见手办的「头骨」世界位置取样平均。GLTFLoader 会把节点名
       * 里的空格换成下划线（`Bip001 Head` → `Bip001_Head`），所以两套写法都试。
       * 找不到就退回整盒中心，至少不会把相机扔到模型外面。
       */
      const headSum = new THREE.Vector3();
      let headCount = 0;
      const sample = new THREE.Vector3();
      let soloFocus: { span: number; lift: number } | null = null;
      let soloSeen = false;
      Object.keys(instances).forEach((key) => {
        const instance = instances[key];
        if (!instance.holder.visible) return;
        if (soloSeen) soloFocus = null;
        soloSeen = true;
        if (instance.figure.headFocus) soloFocus = instance.figure.headFocus;
        let bone: Object3D | null = null;
        instance.holder.traverse((object) => {
          if (bone) return;
          const name = object.name || '';
          if (/^Bip0*1[_\s]?Head(Nub)?$/i.test(name)) bone = object;
        });
        if (!bone) return;
        (bone as Object3D).getWorldPosition(sample);
        headSum.add(sample);
        headCount += 1;
      });
      headFocus = soloSeen ? soloFocus : null;
      if (headCount) {
        headPoint.copy(headSum).divideScalar(headCount);
        headFound = true;
      } else {
        headPoint.copy(frameCenter);
        headFound = false;
      }
    };

    // ---------- 相机 ----------
    const applyView = (name: string) => {
      const preset = VIEWS[name] ?? VIEWS.front;
      /**
       * 取景按「竖直与水平两个方向都要装得下」来算。竖屏手机上水平视野只有二
       * 十几度，只按竖直 FOV 算距离会把人物两侧裁掉——这里取两个半角里更窄的
       * 那个来定距离，永远按最紧的一边让步。
       */
      const halfV = (camera.fov * Math.PI) / 360;
      const halfH = Math.atan(Math.tan(halfV) * Math.max(camera.aspect, 0.35));
      const half = Math.min(halfV, halfH);
      /**
       * 全身机位按整盒外接球算距离；特写机位（带 `span`）用它自己的取景半径，
       * 不然头部相机会沿用全身半径，退得太远就只剩一个头顶。手办给了
       * `headFocus` 就直接用世界单位，免得大头娃和写实头套同一个取景。
       */
      const spanUnits = preset.span
        ? headFocus
          ? headFocus.span
          : preset.span * frameHeight
        : 0;
      const radius = preset.span ? Math.max(spanUnits * 0.5, 0.08) : frameRadius;
      const distance = Math.max((radius / Math.sin(half)) * preset.zoom, 0.4);
      const feetY = frameCenter.y - frameHeight / 2;
      const isHead = preset.focus === 'head' && headFound;
      const lift = isHead && headFocus ? headFocus.lift : preset.lift * frameHeight;
      const target = isHead
        ? new THREE.Vector3(headPoint.x, headPoint.y + lift, headPoint.z)
        : new THREE.Vector3(
            frameCenter.x,
            feetY + frameHeight * preset.target + lift,
            frameCenter.z,
          );
      const dir = new THREE.Vector3(preset.dir[0], preset.dir[1], preset.dir[2]).normalize();
      camera.position.copy(target).addScaledVector(dir, distance);
      controls.target.copy(target);
      controls.update();
    };

    // ---------- 材质与显示开关 ----------
    const applyMaterials = () => {
      const wantAtlas = optAtlas ? optAtlas.checked : true;
      const targetColor = wantAtlas ? 0xffffff : 0xb7b7b7;
      Object.keys(instances).forEach((key) => {
        const instance = instances[key];
        instance.materials.forEach((standard) => {
          if (!standard.isMeshStandardMaterial) return;
          const nextMap = wantAtlas ? (standard.userData.styleMap as Texture | null) ?? null : null;
          const nextNormal = standard.userData.styleNormal !== undefined
            ? (wantAtlas ? (standard.userData.styleNormal as Texture | null) ?? null : null)
            : standard.normalMap;
          const mapChanged = standard.map !== nextMap || standard.normalMap !== nextNormal;
          standard.map = nextMap;
          if (standard.userData.styleNormal !== undefined) standard.normalMap = nextNormal;
          standard.color.set(targetColor);
          // 仅在贴图绑定状态真实改变时触发着色器重编译，避免每次切手办或点开关掉帧。
          if (mapChanged) standard.needsUpdate = true;
        });
      });
    };

    const syncProps = () => {
      const show = optProps ? optProps.checked : true;
      Object.keys(instances).forEach((key) => {
        instances[key].props.forEach((node) => {
          node.visible = show;
        });
      });
    };

    const syncPedestal = () => {
      const show = optPedestal ? optPedestal.checked : true;
      grid.visible = show;
      disc.visible = show;
      beam.visible = show;
    };

    const disposeSkeleton = () => {
      if (!skeletonHelper) return;
      scene.remove(skeletonHelper);
      skeletonHelper.geometry.dispose();
      (skeletonHelper.material as LineBasicMaterial).dispose();
      skeletonHelper = null;
    };

    const syncBones = () => {
      const on = optBones ? optBones.checked : false;
      if (!on) {
        if (skeletonHelper) skeletonHelper.visible = false;
        return;
      }
      const plan = currentPlan();
      const wanted = plan.find((item) => instances[keyOfPlan(item)]?.holder.visible);
      if (!wanted) return;
      const key = keyOfPlan(wanted);
      const instance = instances[key];
      if (!instance) return;
      if (!skeletonHelper || skeletonHelper.userData.owner !== key) {
        disposeSkeleton();
        skeletonHelper = new THREE.SkeletonHelper(instance.holder);
        const helperMaterial = skeletonHelper.material as LineBasicMaterial;
        helperMaterial.color.set(0x3fe0a8);
        helperMaterial.depthTest = false;
        helperMaterial.transparent = true;
        helperMaterial.opacity = 0.88;
        skeletonHelper.userData.owner = key;
        scene.add(skeletonHelper);
      }
      skeletonHelper.visible = true;
    };

    const clearWireframes = () => {
      wireframes.forEach((wire) => {
        if (wire.parent) wire.parent.remove(wire);
        wire.geometry.dispose();
        (wire.material as LineBasicMaterial).dispose();
      });
      wireframes = [];
      wireBuilt = false;
    };

    const buildWireframes = () => {
      clearWireframes();
      const on = optWire ? optWire.checked : false;
      Object.keys(instances).forEach((key) => {
        const instance = instances[key];
        if (!instance.holder.visible) return;
        instance.meshes.forEach((mesh) => {
          if (!mesh.geometry) return;
          const wire = new THREE.LineSegments(
            new THREE.WireframeGeometry(mesh.geometry),
            new THREE.LineBasicMaterial({ color: 0x5fc4ff, transparent: true, opacity: 0.16 }),
          );
          wire.visible = on;
          mesh.add(wire);
          wireframes.push(wire);
        });
      });
      wireBuilt = true;
    };

    const syncWire = () => {
      const on = optWire ? optWire.checked : false;
      if (on && !wireBuilt) {
        buildWireframes();
        return;
      }
      wireframes.forEach((wire) => {
        wire.visible = on;
      });
    };

    const syncDisplay = () => {
      applyMaterials();
      syncProps();
      syncPedestal();
      syncWire();
      syncBones();
    };

    // ---------- 侧栏 ----------
    const activeFigure = (): CabinetFigure => (mode === 'all' ? byId(firstId) ?? firstFigure : byId(mode) ?? firstFigure);

    const setPressed = (group: HTMLElement | null, attribute: string, value: string) => {
      if (!group) return;
      group.querySelectorAll<HTMLButtonElement>('button').forEach((button) => {
        button.setAttribute('aria-pressed', String(button.dataset[attribute] === value));
      });
    };

    const makeButton = (attribute: string, value: string, label: string, pressed: boolean) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset[attribute] = value;
      button.textContent = label;
      button.setAttribute('aria-pressed', String(pressed));
      return button;
    };

    const segClass = (count: number) => (count >= 3 ? 'cab-seg is-three' : count === 1 ? 'cab-seg is-one' : 'cab-seg');

    const parseStatNumber = (raw: string) => Number(raw.replace(/[^\d]/g, '') || 0);

    const renderStyleGroup = (figure: CabinetFigure, isAll: boolean) => {
      // 整柜模式或只有单一配色的手办不需要配色切换，整组藏起来。
      const available = !isAll && figure.styles.length > 1;
      styleGroup.hidden = !available;
      if (styleLabel) styleLabel.hidden = !available;
      styleGroup.innerHTML = '';
      if (!available) return;
      const options = figure.styles.length > 1
        ? figure.styles.map((item) => ({ id: item.id, label: item.label })).concat([{ id: 'both', label: '并排' }])
        : [{ id: figure.styles[0].id, label: figure.styles[0].label }];
      styleGroup.className = segClass(options.length);
      options.forEach((option) => {
        styleGroup.appendChild(makeButton('style', option.id, option.label, option.id === styleId));
      });
    };

    const renderClipGroup = (figure: CabinetFigure) => {
      // 整柜模式下每只手办各播各的待机动作，姿态开关只对单只展位有意义。
      const available = figure.clips.length > 0 && mode !== 'all';
      clipGroup.hidden = !available;
      if (clipLabel) clipLabel.hidden = !available;
      if (clipbar) clipbar.hidden = !available;
      clipGroup.innerHTML = '';
      if (clipbar) clipbar.innerHTML = '';
      if (!available) return;
      const active = figure.clips.some((clip) => clip.id === clipId) ? clipId : figure.clips[0].id;
      clipId = active;
      clipGroup.className = segClass(figure.clips.length);
      figure.clips.forEach((clip) => {
        clipGroup.appendChild(makeButton('clip', clip.id, clip.label, clip.id === active));
        if (clipbar) clipbar.appendChild(makeButton('clip', clip.id, clip.label, clip.id === active));
      });
    };

    const renderDownloads = (items: CabinetDownload[]) => {
      if (!downloads) return;
      downloads.innerHTML = '';
      items.forEach((item) => {
        const li = document.createElement('li');
        const link = document.createElement('a');
        link.href = item.file;
        link.setAttribute('download', '');
        link.appendChild(document.createTextNode(item.label));
        const meta = document.createElement('span');
        meta.textContent = item.meta;
        link.appendChild(meta);
        li.appendChild(link);
        downloads.appendChild(li);
      });
    };

    const syncPanel = () => {
      const isAll = mode === 'all';
      const figure = activeFigure();

      if (plaqueIndex) plaqueIndex.textContent = isAll ? 'ALL' : `NO.${figure.index}`;
      if (plaqueGrade) plaqueGrade.textContent = isAll ? `${figures.length} 只` : figure.grade;
      if (plaqueName) plaqueName.textContent = isAll ? '整柜并排' : figure.name;
      if (plaqueSub) plaqueSub.textContent = isAll ? '全景 · 一格不漏' : `${figure.series} · ${figure.role}`;

      if (isAll) {
        const totalVerts = figures.reduce((sum, item) => sum + parseStatNumber(item.stats.vertices), 0);
        const totalTris = figures.reduce((sum, item) => sum + parseStatNumber(item.stats.triangles), 0);
        const totalBones = figures.reduce((sum, item) => sum + parseStatNumber(item.stats.bones), 0);
        const totalMats = figures.reduce((sum, item) => sum + parseStatNumber(item.stats.materials), 0);
        if (specVerts) specVerts.textContent = totalVerts.toLocaleString('en-US');
        if (specTris) specTris.textContent = totalTris.toLocaleString('en-US');
        if (specBones) specBones.textContent = totalBones.toLocaleString('en-US');
        if (specClips) specClips.textContent = '各自待机';
        if (specMats) specMats.textContent = totalMats.toLocaleString('en-US');
        if (specTex) specTex.textContent = '内嵌 + 外置';
      } else {
        if (specVerts) specVerts.textContent = figure.stats.vertices;
        if (specTris) specTris.textContent = figure.stats.triangles;
        if (specBones) specBones.textContent = figure.stats.bones;
        if (specClips) specClips.textContent = figure.stats.clips;
        if (specMats) specMats.textContent = figure.stats.materials;
        if (specTex) specTex.textContent = figure.stats.textures;
      }

      if (badge) {
        badge.textContent = isAll
          ? `FULL SHELF · ${figures.length} FIGURES`
          : `NO.${figure.index} · ${figure.stats.triangles} TRIS`;
      }
      if (axisBody) {
        // 整柜时把所有手办的骨骼相加，右上角读数才和「3 只手办同时在台上」对得上。
        axisBody.textContent = isAll
          ? String(figures.reduce((sum, item) => sum + parseStatNumber(item.stats.bones), 0))
          : figure.stats.bones;
      }

      if (note) {
        note.textContent = isAll
          ? `整柜模式把 ${figures.length} 只手办按同一比例并排摆在一块展台上，各自循环播放待机动作；骨骼线只跟随最靠左的那只手办。点任意柜格回到单只展位。`
          : figure.note;
      }

      if (modeLabel) modeLabel.hidden = false;
      if (optPropsRow) {
        const hasProps = isAll
          ? figures.some((item) => item.hideProps.length > 0)
          : figure.hideProps.length > 0;
        optPropsRow.hidden = !hasProps;
      }
      renderStyleGroup(figure, isAll);
      renderClipGroup(figure);
      const allDownloads: CabinetDownload[] = [];
      if (isAll) {
        const seenFiles = new Set<string>();
        figures.forEach((item) => {
          const primary = item.downloads[0];
          if (primary && !seenFiles.has(primary.file)) {
            seenFiles.add(primary.file);
            allDownloads.push(primary);
          }
        });
      }
      renderDownloads(isAll ? allDownloads : figure.downloads);

      rail.querySelectorAll<HTMLButtonElement>('.cab-slot').forEach((slot) => {
        slot.setAttribute('aria-pressed', String(slot.dataset.figure === mode));
      });
      setPressed(modeGroup, 'mode', isAll ? 'all' : 'single');
      setPressed(shaderGroup, 'shader', shaderMode);
      setPressed(viewGroup, 'view', viewName);

      if (isAll) {
        if (body) {
          body.style.removeProperty('--cab-accent');
          body.style.removeProperty('--cab-accent-rgb');
          body.style.removeProperty('--cab-accent-light');
          body.style.removeProperty('--cab-accent-light-rgb');
        }
        stage.style.removeProperty('--cab-accent');
        stage.style.removeProperty('--cab-accent-rgb');
        rimLight.color.set(0x8fb2ff);
        shaderUniforms.uCabRimColor.value.set(0x8fb2ff);
      } else {
        if (body) {
          body.style.setProperty('--cab-accent', figure.accent);
          body.style.setProperty('--cab-accent-rgb', figure.accentRgb);
          body.style.setProperty('--cab-accent-light', figure.accentLight);
          body.style.setProperty('--cab-accent-light-rgb', figure.accentLightRgb);
        }
        stage.style.setProperty('--cab-accent', figure.accent);
        stage.style.setProperty('--cab-accent-rgb', figure.accentRgb);
        rimLight.color.set(figure.accent);
        shaderUniforms.uCabRimColor.value.set(figure.accent);
      }
    };

    // ---------- 切换 ----------
    const activate = async (nextMode: string) => {
      const token = ++activateToken;
      mode = nextMode;
      if (nextMode !== 'all') lastFigureId = nextMode;
      const figure = byId(mode);
      if (figure && figure.styles.length && styleId !== 'both') {
        if (!figure.styles.some((item) => item.id === styleId)) styleId = figure.styles[0].id;
      }
      syncPanel();

      announce('正在布置展台…');
      loading.hidden = false;

      const plan = currentPlan();
      const built = await Promise.all(plan.map((item) => ensureInstance(item)));
      if (disposed || token !== activateToken) return;
      if (built.some((item) => !item)) {
        announce('手办没能摆上展台，刷新页面试试。', false);
        return;
      }

      clearWireframes();
      layout(plan);
      syncDisplay();
      applyView(viewName);
      loading.hidden = true;
    };

    // ---------- 事件 ----------
    const onRail = (event: Event) => {
      const target = event.target instanceof Element ? event.target : null;
      const button = target?.closest<HTMLButtonElement>('.cab-slot');
      const next = button?.dataset.figure;
      if (!next || next === mode) return;
      void activate(next);
    };

    const onMode = (event: Event) => {
      const target = event.target instanceof Element ? event.target : null;
      const button = target?.closest<HTMLButtonElement>('button[data-mode]');
      const next = button?.dataset.mode;
      if (!next) return;
      const resolved = next === 'all' ? 'all' : byId(mode) ? mode : lastFigureId;
      if (resolved === mode) return;
      void activate(resolved);
    };

    const onStyle = (event: Event) => {
      const button = (event.target as HTMLElement).closest<HTMLButtonElement>('button[data-style]');
      const next = button?.dataset.style;
      if (!next || next === styleId) return;
      styleId = next;
      void activate(mode);
    };

    const onClip = (event: Event) => {
      const button = (event.target as HTMLElement).closest<HTMLButtonElement>('button[data-clip]');
      const next = button?.dataset.clip;
      if (!next) return;
      clipId = next;
      currentPlan().forEach((item) => {
        const instance = instances[keyOfPlan(item)];
        if (instance && instance.holder.visible) applyClip(instance, next);
      });
      document.querySelectorAll<HTMLButtonElement>('button[data-clip]').forEach((item) => {
        item.setAttribute('aria-pressed', String(item.dataset.clip === next));
      });
    };

    const onShader = (event: Event) => {
      const target = event.target instanceof Element ? event.target : null;
      const button = target?.closest<HTMLButtonElement>('button[data-shader]');
      const next = button?.dataset.shader as 'cel' | 'pbr' | 'holo' | undefined;
      if (!next || next === shaderMode) return;
      shaderMode = next;
      shaderUniforms.uCabMode.value = next === 'cel' ? 0 : next === 'pbr' ? 1 : 2;
      setPressed(shaderGroup, 'shader', next);
    };

    const onView = (event: Event) => {
      const button = (event.target as HTMLElement).closest<HTMLButtonElement>('button[data-view]');
      const next = button?.dataset.view;
      if (!next) return;
      viewName = next;
      applyView(next);
      setPressed(viewGroup, 'view', next);
    };

    const onTurn = () => {
      autoRotate = optTurn ? optTurn.checked : true;
    };

    rail.addEventListener('click', onRail);
    modeGroup?.addEventListener('click', onMode);
    styleGroup.addEventListener('click', onStyle);
    clipGroup.addEventListener('click', onClip);
    clipbar?.addEventListener('click', onClip);
    shaderGroup?.addEventListener('click', onShader);
    viewGroup.addEventListener('click', onView);
    optTurn?.addEventListener('change', onTurn);
    optPedestal?.addEventListener('change', syncPedestal);
    optAtlas?.addEventListener('change', applyMaterials);
    optBones?.addEventListener('change', syncBones);
    optWire?.addEventListener('change', syncWire);
    optProps?.addEventListener('change', syncProps);

    // ---------- 尺寸（ResizeObserver 驱动，渲染帧内零 DOM 布局读取） ----------
    let lastWidth = startWidth;
    let lastHeight = startHeight;
    const syncSize = () => {
      const width = Math.max(stage.clientWidth, 1);
      const height = Math.max(stage.clientHeight, 1);
      if (width === lastWidth && height === lastHeight) return;
      lastWidth = width;
      lastHeight = height;
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      renderer.setSize(width, height);
      applyView(viewName);
    };
    const resizeObserver = typeof ResizeObserver === 'function' ? new ResizeObserver(syncSize) : null;
    resizeObserver?.observe(stage);
    window.addEventListener('resize', syncSize, { passive: true });

    // ---------- 载入 ----------
    try {
      announce('正在下载并解析手办…');
      await activate(mode);
      if (disposed) return;
    } catch (error) {
      loading.hidden = false;
      announce(`手办没能摆上展台：${error instanceof Error ? error.message : String(error)}`, false);
      return;
    }

    // ---------- 循环（离屏或切标签时自动暂停 WebGL，零每帧堆分配） ----------
    const clock = new THREE.Clock();
    let stageVisible = true;
    const tick = () => {
      if (disposed) return;
      const delta = Math.min(clock.getDelta(), 0.1);
      shaderUniforms.uCabTime.value += delta;
      for (let i = 0; i < activeInstances.length; i += 1) {
        const instance = activeInstances[i];
        if (autoRotate) instance.holder.rotation.y += delta * 0.42;
        instance.mixer.update(delta);
      }
      controls.update();
      // 更新视图空间主光方向，让自定义卡通/轮廓着色器与真实主光同步。
      viewNormalMatrix.getNormalMatrix(camera.matrixWorldInverse);
      shaderUniforms.uCabKeyDir.value.copy(keyWorldDir).applyMatrix3(viewNormalMatrix).normalize();
      // 贴脸补光永远从相机这一侧斜上方打过去，绕着手办转也不会把脸留在阴影里。
      faceLight.position.set(camera.position.x, camera.position.y + 0.6, camera.position.z);
      faceLight.target.position.copy(controls.target);
      faceLight.target.updateMatrixWorld();
      renderer.render(scene, camera);
    };

    const syncLoop = () => {
      if (disposed) return;
      if (document.hidden || !stageVisible) {
        renderer.setAnimationLoop(null);
      } else {
        clock.getDelta();
        renderer.setAnimationLoop(tick);
      }
    };
    const visibilityObserver = typeof IntersectionObserver === 'function'
      ? new IntersectionObserver(([entry]) => {
        stageVisible = entry.isIntersecting;
        syncLoop();
      })
      : null;
    visibilityObserver?.observe(stage);
    document.addEventListener('visibilitychange', syncLoop);
    syncLoop();

    // ---------- 释放 ----------
    teardown = () => {
      renderer.setAnimationLoop(null);
      resizeObserver?.disconnect();
      visibilityObserver?.disconnect();
      window.removeEventListener('resize', syncSize);
      document.removeEventListener('visibilitychange', syncLoop);
      rail.removeEventListener('click', onRail);
      modeGroup?.removeEventListener('click', onMode);
      styleGroup.removeEventListener('click', onStyle);
      clipGroup.removeEventListener('click', onClip);
      clipbar?.removeEventListener('click', onClip);
      shaderGroup?.removeEventListener('click', onShader);
      viewGroup.removeEventListener('click', onView);
      optTurn?.removeEventListener('change', onTurn);
      optPedestal?.removeEventListener('change', syncPedestal);
      optAtlas?.removeEventListener('change', applyMaterials);
      optBones?.removeEventListener('change', syncBones);
      optWire?.removeEventListener('change', syncWire);
      optProps?.removeEventListener('change', syncProps);
      controls.dispose();
      clearWireframes();
      disposeSkeleton();
      Object.keys(instances).forEach((key) => {
        const instance = instances[key];
        instance.mixer.stopAllAction();
        instance.mixer.uncacheRoot(instance.holder);
        instance.textures.forEach((texture) => texture.dispose());
        delete instances[key];
      });
      scene.traverse((object) => {
        const mesh = object as Mesh;
        if (mesh.geometry) mesh.geometry.dispose();
        const material = mesh.material as Material | Material[] | undefined;
        if (Array.isArray(material)) material.forEach((item) => item.dispose());
        else if (material) material.dispose();
      });
      textureCache.forEach((texture) => texture.dispose());
      textureCache.clear();
      envRT.dispose();
      renderer.dispose();
      if (canvas.parentNode) canvas.parentNode.removeChild(canvas);
    };
  };

  // 弱网下不替访客决定要不要付这几 MB。
  if (isConstrainedConnection()) {
    loading.hidden = false;
    const retry = document.createElement('button');
    retry.type = 'button';
    retry.className = 'cab-retry';
    retry.textContent = '仍要加载手办';
    retry.addEventListener('click', () => {
      retry.remove();
      announce('正在准备展台…', true);
      void start();
    }, { once: true });
    announce('当前网络被标记为省流量或较慢，手办（约 5 MB）没有自动开始下载。', false);
    loading.appendChild(retry);
  } else {
    void start();
  }

  // ClientRouter 不会销毁旧文档里的 WebGL 上下文。不主动释放就会随每次往返累积，
  // 而浏览器的上下文上限通常只有 16 个——用完再进来就只剩黑屏。
  document.addEventListener('astro:before-swap', () => {
    disposed = true;
    teardown?.();
    teardown = undefined;
  }, { once: true });
};

document.addEventListener('astro:page-load', initCabinet);
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initCabinet, { once: true });
else initCabinet();
