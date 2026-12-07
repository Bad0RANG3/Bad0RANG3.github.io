// Tree-shaken Three.js bundle for the 3D figure cabinet.
// Keeping named exports in one lazy entry lets Rollup drop every unused
// geometry, loader, helper, curve, audio and camera class while delivering the
// renderer, GLTFLoader and OrbitControls in a single HTTP request.
export {
  ACESFilmicToneMapping,
  AdditiveBlending,
  AnimationMixer,
  Box3,
  Clock,
  Color,
  CylinderGeometry,
  DirectionalLight,
  DoubleSide,
  GridHelper,
  Group,
  HemisphereLight,
  LineBasicMaterial,
  LineSegments,
  LinearMipmapLinearFilter,
  LoopRepeat,
  Matrix3,
  Mesh,
  MeshBasicMaterial,
  PMREMGenerator,
  PerspectiveCamera,
  PlaneGeometry,
  RepeatWrapping,
  SRGBColorSpace,
  Scene,
  ShaderMaterial,
  SkeletonHelper,
  TextureLoader,
  Vector3,
  WebGLRenderer,
  WireframeGeometry,
} from 'three';

export { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
export { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
