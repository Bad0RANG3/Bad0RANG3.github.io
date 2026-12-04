// 模型查看器工具页的浏览器端逻辑。
//
// 结构与 `ncm.ts` 一致：绑定全部发生在 `initModelViewer()` 里，靠 `astro:page-load`
// 在每次客户端导航后重新执行，`dataset.bound` 防止同一次导航绑两遍。
// ClientRouter 只替换 DOM、不求值模块，所以模块顶层只放纯缓存，不碰 DOM。
//
// 三个体积上的决定：
//  1. three.js 走动态 import。它是 ~700 kB 的渲染器，首页和文章页都用不到；静态
//     import 会把它塞进每个访客的首次下载。动态 import 后它只在这个页面被请求，
//     且 `kitPromise` 会在本次会话内复用。
//  2. GLB 与贴图放在 `public/media/cia-girl/`，用普通 HTTP 请求取，不内联 base64。
//     内联版（离线单文件查看器）是 4.2 MB 的 HTML：无法流式解析、无法单独缓存、
//     还会拖慢首字节，对站内页面是纯粹的负担。
//  3. 几何分 HD / 原版两份，按需取。默认只拉 HD 这份 3.5 MB 的；切画质时才拉
//     另一份。原版那份 312 KB，切过去几乎无感。
//
// 弱网保护：`isConstrainedConnection()` 命中时（省流量模式 / 2G / 3G / 下行 <1.5 Mbps）
// 不自动开始下载，改成一个「仍要加载模型」按钮，让访客自己决定要不要付这 3.5 MB。

import { isConstrainedConnection } from '../lib/network';

type Three = typeof import('three');
type Group = InstanceType<Three['Group']>;
type Texture = InstanceType<Three['Texture']>;
type LineBasicMaterial = InstanceType<Three['LineBasicMaterial']>;
type MeshStandardMaterial = InstanceType<Three['MeshStandardMaterial']>;
type SkeletonHelper = InstanceType<Three['SkeletonHelper']>;

interface RendererKit {
  THREE: Three;
  GLTFLoader: typeof import('three/examples/jsm/loaders/GLTFLoader.js').GLTFLoader;
  OrbitControls: typeof import('three/examples/jsm/controls/OrbitControls.js').OrbitControls;
}

/** three.js 与两个 addon 合成一个 promise：一次请求，本次会话内永久复用。 */
let kitPromise: Promise<RendererKit> | undefined;
const loadKit = (): Promise<RendererKit> => {
  kitPromise ??= Promise.all([
    import('three'),
    import('three/examples/jsm/loaders/GLTFLoader.js'),
    import('three/examples/jsm/controls/OrbitControls.js'),
  ]).then(([three, gltf, orbit]) => ({
    THREE: three,
    GLTFLoader: gltf.GLTFLoader,
    OrbitControls: orbit.OrbitControls,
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

type Variant = 'a' | 'b';
type Mode = Variant | 'both';
type Quality = 'hd' | 'sd';
type ViewName = 'front' | 'back' | 'left' | 'right' | 'head' | 'full';

interface StageData {
  glb: Record<Quality, string>;
  albedo: Record<string, string>;
  normal: Record<string, string>;
  stats: Record<Quality, { verts: string; tris: string; tex: string }>;
  asset: Record<Variant, string>;
}

/** 键位：`hd-a` / `hd-b` / `sd-a` / `sd-b`。几何只在 HD 与 SD 之间不同。 */
const keyOf = (quality: Quality, variant: Variant) => `${quality}-${variant}`;

const readStageData = (stage: HTMLElement): StageData | null => {
  const d = stage.dataset;
  if (!d.glbHd || !d.glbSd) return null;
  return {
    glb: { hd: d.glbHd, sd: d.glbSd },
    albedo: {
      'hd-a': d.texAlbedoHdA ?? '',
      'hd-b': d.texAlbedoHdB ?? '',
      'sd-a': d.texAlbedoSdA ?? '',
      'sd-b': d.texAlbedoSdB ?? '',
    },
    normal: { 'hd-a': d.texNormalHdA ?? '', 'hd-b': d.texNormalHdB ?? '' },
    stats: {
      hd: {
        verts: d.statHdVerts ?? '',
        tris: d.statHdTris ?? '',
        tex: d.statHdTex ?? '',
      },
      sd: {
        verts: d.statSdVerts ?? '',
        tris: d.statSdTris ?? '',
        tex: d.statSdTex ?? '',
      },
    },
    asset: { a: d.assetA ?? '', b: d.assetB ?? '' },
  };
};

const initModelViewer = () => {
  const stage = document.querySelector<HTMLElement>('#mv-stage');
  const loading = document.querySelector<HTMLElement>('#mv-loading');
  const loadingText = document.querySelector<HTMLElement>('#mv-loading-text');
  const badge = document.querySelector<HTMLElement>('#mv-badge');
  const axisTris = document.querySelector<HTMLElement>('#mv-axis-tris');
  const statVerts = document.querySelector<HTMLElement>('#mv-stat-verts');
  const statTris = document.querySelector<HTMLElement>('#mv-stat-tris');
  const statTex = document.querySelector<HTMLElement>('#mv-stat-tex');
  const statRes = document.querySelector<HTMLElement>('#mv-stat-res');
  const variantGroup = document.querySelector<HTMLElement>('#mv-variant');
  const qualityGroup = document.querySelector<HTMLElement>('#mv-quality');
  const viewGroup = document.querySelector<HTMLElement>('#mv-view');
  const optRotate = document.querySelector<HTMLInputElement>('#mv-opt-rotate');
  const optAlbedo = document.querySelector<HTMLInputElement>('#mv-opt-albedo');
  const optNormal = document.querySelector<HTMLInputElement>('#mv-opt-normal');
  const optBones = document.querySelector<HTMLInputElement>('#mv-opt-bones');
  const optWire = document.querySelector<HTMLInputElement>('#mv-opt-wire');

  // 当前不是本页就静默退出——页面控制器会在每次导航被调用，不能抛。
  if (!stage || !loading || !loadingText || !badge || !statVerts || !statTris
    || !variantGroup || !qualityGroup || !viewGroup || !statTex || !statRes || !axisTris
    || !optRotate || !optAlbedo || !optNormal || !optBones || !optWire) return;

  if (stage.dataset.bound === '1') return;
  stage.dataset.bound = '1';

  const data = readStageData(stage);
  if (!data) {
    loadingText.textContent = '页面缺少模型路径，无法加载。';
    return;
  }

  let mode: Mode = 'a';
  let quality: Quality = 'hd';
  let autoRotate = true;
  let disposed = false;
  let teardown: (() => void) | undefined;

  const announce = (text: string) => {
    loadingText.textContent = text;
  };

  /** 没有可用 WebGL 时给出可读说明，而不是抛进去让整页听天由命。 */
  const webglAvailable = () => {
    try {
      const probe = document.createElement('canvas');
      return Boolean(probe.getContext('webgl2') ?? probe.getContext('webgl'));
    } catch {
      return false;
    }
  };

  const start = async () => {
    if (disposed) return;

    if (!webglAvailable()) {
      announce('这台设备或浏览器没有可用的 WebGL，3D 预览无法显示。左侧的 GLB 与贴图仍然可以下载。');
      return;
    }

    let kit: RendererKit;
    try {
      announce('正在载入渲染器…');
      kit = await loadKit();
    } catch {
      announce('渲染器没能载入，请检查网络后刷新页面。');
      return;
    }
    if (disposed) return;

    const { THREE, GLTFLoader, OrbitControls } = kit;

    // ---------- 基础三件套 ----------
    const startWidth = Math.max(stage.clientWidth, 1);
    const startHeight = Math.max(stage.clientHeight, 1);

    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(startWidth, startHeight);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.02;
    const canvas = renderer.domElement;
    stage.insertBefore(canvas, stage.firstChild);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x090c11);

    const camera = new THREE.PerspectiveCamera(32, startWidth / startHeight, 0.01, 100);
    camera.position.set(0, 0.95, 3.7);

    const controls = new OrbitControls(camera, canvas);
    controls.target.set(0, 0.9, 0);
    controls.enableDamping = true;
    controls.dampingFactor = 0.075;
    controls.minDistance = 0.2;
    controls.maxDistance = 12;
    controls.update();

    const keyLight = new THREE.DirectionalLight(0xfff4ea, 2.7);
    keyLight.position.set(2.2, 3.4, 2.6);
    const fillLight = new THREE.DirectionalLight(0x9dc4ff, 1.05);
    fillLight.position.set(-2.9, 1.2, 1.8);
    const rimLight = new THREE.DirectionalLight(0xff9e86, 2.3);
    rimLight.position.set(-0.6, 1.9, -3.0);
    const ambient = new THREE.HemisphereLight(0x91aada, 0x171c25, 0.92);
    scene.add(keyLight, fillLight, rimLight, ambient);

    const grid = new THREE.GridHelper(9, 36, 0x27313f, 0x151b24);
    const gridMaterial = grid.material as LineBasicMaterial;
    gridMaterial.transparent = true;
    gridMaterial.opacity = 0.55;
    scene.add(grid);

    const discMaterial = new THREE.MeshBasicMaterial({ color: 0x151d28, transparent: true, opacity: 0.55 });
    const disc = new THREE.Mesh(new THREE.CircleGeometry(0.62, 64).rotateX(-Math.PI / 2), discMaterial);
    disc.position.y = 0.0008;
    scene.add(disc);

    // ---------- 贴图 ----------
    const textures: Partial<Record<string, Texture | null>> = {};

    const loadTexture = (url: string, isColor: boolean) => new Promise<Texture | null>((resolve) => {
      if (!url) {
        resolve(null);
        return;
      }
      new THREE.TextureLoader().load(url, (texture) => {
        // glTF 的 UV 原点在左上角，贴图不能再翻一次。
        texture.flipY = false;
        texture.wrapS = THREE.RepeatWrapping;
        texture.wrapT = THREE.RepeatWrapping;
        texture.minFilter = THREE.LinearMipmapLinearFilter;
        if (isColor) texture.colorSpace = THREE.SRGBColorSpace;
        texture.anisotropy = renderer.capabilities.getMaxAnisotropy();
        texture.needsUpdate = true;
        resolve(texture);
      }, undefined, () => resolve(null));
    });

    const ensureTextures = async (which: Quality) => {
      const jobs: Array<{ key: string; url: string; color: boolean }> = [
        { key: `${which}-a`, url: data.albedo[`${which}-a`] ?? '', color: true },
        { key: `${which}-b`, url: data.albedo[`${which}-b`] ?? '', color: true },
      ];
      if (which === 'hd') {
        jobs.push(
          { key: 'hd-a', url: data.normal['hd-a'] ?? '', color: false },
          { key: 'hd-b', url: data.normal['hd-b'] ?? '', color: false },
        );
      }
      await Promise.all(jobs.map(async (job) => {
        const slot = `${job.key}-${job.color ? 'albedo' : 'normal'}`;
        if (slot in textures) return;
        textures[slot] = await loadTexture(job.url, job.color);
      }));
    };

    // ---------- 模型实例 ----------
    const GAP = 0.62;
    const roots: Partial<Record<string, Group>> = {};
    const materials: Partial<Record<string, MeshStandardMaterial>> = {};
    const wireframes: Array<InstanceType<Three['LineSegments']>> = [];
    let wireBuilt = false;
    let skeletonHelper: SkeletonHelper | null = null;

    const parseGlb = (buffer: ArrayBuffer) => new Promise<Group>((resolve, reject) => {
      new GLTFLoader().parse(buffer, '', (gltf) => resolve(gltf.scene), reject);
    });

    const ensureRoot = async (qualityOfRoot: Quality, variant: Variant) => {
      const key = keyOf(qualityOfRoot, variant);
      if (roots[key]) return roots[key];
      const buffer = await fetchGlb(data.glb[qualityOfRoot]);
      if (disposed) return undefined;
      const root = await parseGlb(buffer);
      root.visible = false;
      root.traverse((object) => {
        const mesh = object as InstanceType<Three['Mesh']>;
        if (!mesh.isMesh) return;
        const material = mesh.material as MeshStandardMaterial;
        material.side = THREE.DoubleSide;
        material.metalness = 0;
        material.roughness = qualityOfRoot === 'hd' ? 0.62 : 0.85;
        material.alphaTest = 0.35;
        material.needsUpdate = true;
        materials[key] = material;
      });
      scene.add(root);
      roots[key] = root;
      return root;
    };

    const ensureQuality = async (which: Quality) => {
      await Promise.all([ensureRoot(which, 'a'), ensureRoot(which, 'b')]);
    };

    const applyMaterials = () => {
      const wantAlbedo = optAlbedo.checked;
      const wantNormal = optNormal.checked;
      Object.keys(materials).forEach((key) => {
        const material = materials[key];
        if (!material) return;
        const which: Quality = key.indexOf('hd') === 0 ? 'hd' : 'sd';
        const albedo = textures[`${key}-albedo`] ?? null;
        const normal = which === 'hd' ? textures[`${key}-normal`] ?? null : null;
        material.map = wantAlbedo ? albedo : null;
        material.normalMap = wantNormal ? normal : null;
        material.normalScale.set(1, 1);
        material.color.set(material.map ? 0xffffff : 0xb9b9b9);
        material.needsUpdate = true;
      });
    };

    const visibleKeys = (): string[] => (mode === 'both'
      ? [keyOf(quality, 'a'), keyOf(quality, 'b')]
      : [keyOf(quality, mode as Variant)]);

    // ---------- 侧栏读数 ----------
    const syncPanel = () => {
      const stat = data.stats[quality];
      statVerts.textContent = stat.verts;
      statTris.textContent = stat.tris;
      statTex.textContent = stat.tex;
      badge.textContent = `${quality === 'hd' ? 'HD' : '原版'} · ${stat.tris} TRIS`;
      axisTris.textContent = stat.tris;
      statRes.textContent = mode === 'both'
        ? `${data.asset.a} + ${data.asset.b}`
        : data.asset[mode];
      variantGroup.querySelectorAll<HTMLButtonElement>('button').forEach((button) => {
        button.setAttribute('aria-pressed', String(button.dataset.variant === mode));
      });
      qualityGroup.querySelectorAll<HTMLButtonElement>('button').forEach((button) => {
        button.setAttribute('aria-pressed', String(button.dataset.quality === quality));
      });
    };

    const refresh = () => {
      Object.keys(roots).forEach((key) => {
        const root = roots[key];
        if (root) root.visible = false;
      });
      const keys = visibleKeys();
      keys.forEach((key, index) => {
        const root = roots[key];
        if (!root) return;
        root.visible = true;
        root.position.x = keys.length === 2 ? (index === 0 ? -GAP : GAP) : 0;
      });
      if (skeletonHelper) skeletonHelper.visible = optBones.checked;
      applyMaterials();
      syncPanel();
    };

    // ---------- 视角 ----------
    const VIEWS: Record<'one' | 'two', Record<ViewName, [number[], number[]]>> = {
      one: {
        front: [[0, 0.95, 3.7], [0, 0.9, 0]],
        back: [[0, 0.95, -3.7], [0, 0.9, 0]],
        left: [[-3.7, 0.95, 0], [0, 0.9, 0]],
        right: [[3.7, 0.95, 0], [0, 0.9, 0]],
        head: [[0.52, 1.62, 0.86], [0, 1.545, 0]],
        full: [[0, 1.0, 4.6], [0, 0.88, 0]],
      },
      two: {
        front: [[0, 1.05, 5.1], [0, 0.9, 0]],
        back: [[0, 1.05, -5.1], [0, 0.9, 0]],
        left: [[-5.1, 1.05, 0], [0, 0.9, 0]],
        right: [[5.1, 1.05, 0], [0, 0.9, 0]],
        head: [[0.52, 1.78, 2.1], [0, 1.545, 0]],
        full: [[0, 1.1, 6.2], [0, 0.88, 0]],
      },
    };

    const applyView = (name: ViewName) => {
      const set = mode === 'both' ? VIEWS.two : VIEWS.one;
      const preset = set[name];
      camera.position.set(preset[0][0], preset[0][1], preset[0][2]);
      controls.target.set(preset[1][0], preset[1][1], preset[1][2]);
      controls.update();
    };

    // ---------- 事件 ----------
    const onVariant = async (event: Event) => {
      const button = (event.target as HTMLElement).closest<HTMLButtonElement>('button[data-variant]');
      const next = button?.dataset.variant as Mode | undefined;
      if (!next || next === mode) return;
      mode = next;
      await ensureQuality(quality);
      if (disposed) return;
      refresh();
      applyView('front');
    };

    const onQuality = async (event: Event) => {
      const button = (event.target as HTMLElement).closest<HTMLButtonElement>('button[data-quality]');
      const next = button?.dataset.quality as Quality | undefined;
      if (!next || next === quality) return;
      quality = next;
      announce('正在切换几何…');
      loading.hidden = false;
      await ensureTextures(quality);
      await ensureQuality(quality);
      if (disposed) return;
      loading.hidden = true;
      refresh();
    };

    const onView = (event: Event) => {
      const button = (event.target as HTMLElement).closest<HTMLButtonElement>('button[data-view]');
      const next = button?.dataset.view as ViewName | undefined;
      if (!next) return;
      applyView(next);
      viewGroup.querySelectorAll<HTMLButtonElement>('button').forEach((item) => {
        item.setAttribute('aria-pressed', String(item === button));
      });
    };

    const onRotate = () => {
      autoRotate = optRotate.checked;
    };

    const onMaterialToggle = () => {
      applyMaterials();
    };

    const onBones = () => {
      if (skeletonHelper) skeletonHelper.visible = optBones.checked;
    };

    const buildWireframes = () => {
      Object.keys(roots).forEach((key) => {
        roots[key]?.traverse((object) => {
          const mesh = object as InstanceType<Three['SkinnedMesh']>;
          if (!mesh.isSkinnedMesh) return;
          const wire = new THREE.LineSegments(
            new THREE.WireframeGeometry(mesh.geometry),
            new THREE.LineBasicMaterial({ color: 0x5fc4ff, transparent: true, opacity: 0.11 }),
          );
          wire.visible = optWire.checked;
          mesh.add(wire);
          wireframes.push(wire);
        });
      });
      wireBuilt = true;
    };

    const onWire = () => {
      if (optWire.checked && !wireBuilt) buildWireframes();
      wireframes.forEach((wire) => {
        wire.visible = optWire.checked;
      });
    };

    variantGroup.addEventListener('click', onVariant);
    qualityGroup.addEventListener('click', onQuality);
    viewGroup.addEventListener('click', onView);
    optRotate.addEventListener('change', onRotate);
    optAlbedo.addEventListener('change', onMaterialToggle);
    optNormal.addEventListener('change', onMaterialToggle);
    optBones.addEventListener('change', onBones);
    optWire.addEventListener('change', onWire);

    // ---------- 尺寸 ----------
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
    };

    // ---------- 载入 ----------
    try {
      announce('正在下载并解析模型…');
      await ensureTextures('hd');
      if (disposed) return;
      await ensureQuality('hd');
      if (disposed) return;

      const hero = roots[keyOf('hd', 'a')];
      if (hero) {
        skeletonHelper = new THREE.SkeletonHelper(hero);
        skeletonHelper.visible = false;
        const helperMaterial = skeletonHelper.material as LineBasicMaterial;
        helperMaterial.color.set(0x3fe0a8);
        helperMaterial.depthTest = false;
        helperMaterial.transparent = true;
        helperMaterial.opacity = 0.92;
        scene.add(skeletonHelper);
      }

      refresh();
      applyView('front');
      loading.hidden = true;
    } catch (error) {
      announce(`模型没能加载出来：${error instanceof Error ? error.message : String(error)}`);
      return;
    }

    // ---------- 循环 ----------
    const clock = new THREE.Clock();
    renderer.setAnimationLoop(() => {
      if (disposed) return;
      const delta = clock.getDelta();
      if (autoRotate) {
        visibleKeys().forEach((key) => {
          const root = roots[key];
          if (root) root.rotation.y += delta * 0.48;
        });
      }
      syncSize();
      controls.update();
      renderer.render(scene, camera);
    });

    // ---------- 释放 ----------
    teardown = () => {
      renderer.setAnimationLoop(null);
      variantGroup.removeEventListener('click', onVariant);
      qualityGroup.removeEventListener('click', onQuality);
      viewGroup.removeEventListener('click', onView);
      optRotate.removeEventListener('change', onRotate);
      optAlbedo.removeEventListener('change', onMaterialToggle);
      optNormal.removeEventListener('change', onMaterialToggle);
      optBones.removeEventListener('change', onBones);
      optWire.removeEventListener('change', onWire);
      controls.dispose();
      scene.traverse((object) => {
        const mesh = object as InstanceType<Three['Mesh']>;
        if (mesh.geometry) mesh.geometry.dispose();
        const material = mesh.material;
        if (Array.isArray(material)) material.forEach((item) => item.dispose());
        else if (material) material.dispose();
      });
      Object.keys(textures).forEach((key) => {
        textures[key]?.dispose();
      });
      renderer.dispose();
      if (canvas.parentNode) canvas.parentNode.removeChild(canvas);
    };
  };

  // 弱网下不替访客决定要不要付这 3.5 MB。
  if (isConstrainedConnection()) {
    const retry = document.createElement('button');
    retry.type = 'button';
    retry.className = 'mv-retry';
    retry.textContent = '仍要加载模型';
    retry.addEventListener('click', () => {
      retry.remove();
      announce('正在准备模型…');
      void start();
    }, { once: true });
    loadingText.textContent = '当前网络被标记为省流量或较慢，模型（约 3.5 MB）没有自动开始下载。';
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

document.addEventListener('astro:page-load', initModelViewer);
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initModelViewer, { once: true });
else initModelViewer();
