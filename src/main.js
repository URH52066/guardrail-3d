// ============================================================
// 护栏 3D 预览（Vite + Three.js）
// 功能：
//   1. 用 DRACOLoader 加载 Draco 压缩的 models/护栏.glb（1.2m 长），居中放置，轨道控制器对准模型中心
//   2. 右侧面板：黑色 / 白色 / 金色 切换 box_frame 材质颜色
//   3. 长度输入框（cm）：整体等比例缩放，比例 = 输入值 / 120
//   4. 重置按钮：恢复默认颜色(#1a1a1a)与默认长度(120cm)
// 单位约定：1 个 Three.js 单位 = 1 米
// ============================================================

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';

// ------------------------------------------------------------
// 0. 常量配置
// ------------------------------------------------------------
// 用相对模块地址定位模型：Vite 开发/构建、静态预览三种方式都能找到 models/护栏.glb
const MODEL_URL = new URL('../models/护栏.glb', import.meta.url).href;

const FRAME_MATERIAL_NAME = 'box_frame';   // 需要变色的材质名（与 Blender 里完全一致）
const DEFAULT_FRAME_COLOR = '#1a1a1a';     // 默认边框色：黑色
const DEFAULT_LENGTH_CM = 120;             // 默认长度 120cm（对应模型原始 1.2m）
const MIN_LENGTH_CM = 20;                  // 允许输入的最小长度
const MAX_LENGTH_CM = 800;                 // 允许输入的最大长度（防止镜头远裁剪面不够）

const FOV = 45;                            // 相机垂直视野角
const FIT_MARGIN = 1.18;                   // 取景余量：物体四周留约 18% 空白
const NEAR = 0.05;
const FAR = 300;
const VIEW_DIR = new THREE.Vector3(1, 0.62, 1.15).normalize(); // 初始观察方向：右前上方

// ------------------------------------------------------------
// 1. DOM 引用
// ------------------------------------------------------------
const viewer = document.getElementById('viewer');           // 3D 画布容器
const bootTip = document.getElementById('boot-tip');        // 加载 / 报错提示层
const colorOptions = document.getElementById('color-options'); // 颜色按钮组
const lengthInput = document.getElementById('length-input');   // 长度输入框
const ratioValue = document.getElementById('ratio-value');     // 缩放比例读数
const resetBtn = document.getElementById('reset-btn');         // 重置按钮

// ------------------------------------------------------------
// 2. 场景 / 相机 / 渲染器 / 控制器
// ------------------------------------------------------------
const scene = new THREE.Scene();
scene.background = new THREE.Color('#f5f5f5');

// 相机宽高比取“3D 区域”的尺寸（窗口宽度要减去右侧 240px 面板），不是整个窗口
const camera = new THREE.PerspectiveCamera(FOV, viewer.clientWidth / Math.max(viewer.clientHeight, 1), NEAR, FAR);
camera.position.copy(VIEW_DIR).multiplyScalar(2.4);

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(viewer.clientWidth, viewer.clientHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2)); // 高分屏清晰，上限 2 倍保护性能
renderer.outputColorSpace = THREE.SRGBColorSpace;              // sRGB 输出，颜色不发灰
renderer.domElement.style.width = '100%';
renderer.domElement.style.height = '100%';
viewer.appendChild(renderer.domElement);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;         // 惯性阻尼，拖拽更顺滑
controls.dampingFactor = 0.06;
controls.enablePan = false;            // 禁用平移，避免把模型拖出视野（只允许旋转 + 缩放）
controls.target.set(0, 0.4, 0);        // 先给个大致目标，模型加载后对准模型中心
controls.maxPolarAngle = Math.PI / 2;  // 不能转到地平线以下
controls.update();

// ------------------------------------------------------------
// 3. 灯光（产品展示风格的干净布光）
// ------------------------------------------------------------
scene.add(new THREE.HemisphereLight(0xffffff, 0xd4d7dc, 1.15)); // 半球光：天空白 + 地面浅灰，暗部柔和

const keyLight = new THREE.DirectionalLight(0xffffff, 1.9);     // 主光：右前上方
keyLight.position.set(3, 5, 4);
scene.add(keyLight);

const fillLight = new THREE.DirectionalLight(0xffffff, 0.55);   // 辅光：左后方补光
fillLight.position.set(-4, 2.5, -3);
scene.add(fillLight);

// ------------------------------------------------------------
// 4. 状态
// ------------------------------------------------------------
const state = {
  frameColor: DEFAULT_FRAME_COLOR, // 当前边框颜色
  lengthCm: DEFAULT_LENGTH_CM      // 当前长度（cm）
};

let model = null;          // GLB 根节点
let frameMaterials = [];   // 模型里所有名为 box_frame 的材质引用（本模型为 1 个）
let firstFrameRendered = false;

// ------------------------------------------------------------
// 5. 相机取景：always 对准模型中心，并保证模型完整入镜
// ------------------------------------------------------------
const _box = new THREE.Box3();
const _sphere = new THREE.Sphere();
const _dir = new THREE.Vector3();

function fitCameraToModel() {
  if (!model) return;

  // 用当前（已缩放的）模型世界包围盒求中心与包围球半径
  _box.setFromObject(model);
  _box.getBoundingSphere(_sphere);
  const center = _sphere.center;
  const radius = _sphere.radius;

  // 距离 = 半径 / sin(半个较窄视野角) × 余量；竖屏时水平视野更窄，取它兜底
  const vFov = THREE.MathUtils.degToRad(FOV);
  const hFov = 2 * Math.atan(Math.tan(vFov / 2) * camera.aspect);
  const distance = (radius / Math.sin(Math.min(vFov, hFov) / 2)) * FIT_MARGIN;

  // 保留用户当前的观察方向，只重算距离和观察目标
  _dir.copy(camera.position).sub(controls.target);
  if (_dir.lengthSq() < 1e-8) _dir.copy(VIEW_DIR);
  _dir.normalize();

  // 轨道控制器目标点 = 模型中心（模型缩放后中心高度会变，这里每次都重新对准）
  controls.target.copy(center);
  camera.position.copy(center).addScaledVector(_dir, distance);
  camera.lookAt(center);

  // 缩放范围跟着模型大小走：最近不能穿进模型，最远别缩成一个点
  controls.minDistance = radius * 1.1;
  controls.maxDistance = radius * 16;
  controls.update();
}

// ------------------------------------------------------------
// 6. 边框颜色切换
// ------------------------------------------------------------
function applyFrameColor(hex) {
  state.frameColor = hex;
  // 直接改材质颜色的 RGB，GPU 下一帧就生效，无需重建材质/重新编译着色器 -> 连续快速点击也不卡
  for (const mat of frameMaterials) mat.color.set(hex);
}

function setActiveColorButton(hex) {
  const target = hex.toLowerCase();
  for (const btn of colorOptions.querySelectorAll('.color-btn')) {
    const active = btn.dataset.color.toLowerCase() === target;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-pressed', active ? 'true' : 'false');
  }
}

// 事件委托：只在按钮组上绑一个监听，点击按钮或其内部文字/色块都能命中
colorOptions.addEventListener('click', (event) => {
  const btn = event.target.closest('.color-btn');
  if (!btn) return;
  const hex = btn.dataset.color;
  applyFrameColor(hex);
  setActiveColorButton(hex);
});

// ------------------------------------------------------------
// 7. 长度缩放：比例 = 输入值 / 120，三轴同一比例 -> 不会拉伸变形
// ------------------------------------------------------------
function clampLength(cm) {
  return Math.min(MAX_LENGTH_CM, Math.max(MIN_LENGTH_CM, cm));
}

function applyLength(cm) {
  const scale = cm / DEFAULT_LENGTH_CM; // 120cm -> 1；50cm -> 0.4167；200cm -> 1.6667
  state.lengthCm = cm;

  if (model) {
    model.scale.setScalar(scale); // x/y/z 用同一个比例，保证等比例缩放
    fitCameraToModel();           // 模型变大变小后重新取景，目标点仍对准模型中心
  }

  ratioValue.textContent = '×' + scale.toFixed(2); // 实时显示当前缩放比例
}

// 输入过程中：合法值(20–800)立即生效；空值/超范围只标红提示、不改模型，避免打字中途模型乱跳
lengthInput.addEventListener('input', () => {
  const raw = lengthInput.value.trim();
  if (raw === '') {
    lengthInput.classList.remove('is-invalid');
    return;
  }
  const n = Number(raw);
  if (!Number.isFinite(n)) return;

  if (n < MIN_LENGTH_CM || n > MAX_LENGTH_CM) {
    lengthInput.classList.add('is-invalid');
    return;
  }
  lengthInput.classList.remove('is-invalid');
  applyLength(n);
});

// 失焦 / 回车 / 点上下箭头后：把非法值规范化（空 -> 120，超范围 -> 夹到 20 或 800）
function commitLengthInput() {
  let n = Number(lengthInput.value);
  if (lengthInput.value.trim() === '' || !Number.isFinite(n)) n = DEFAULT_LENGTH_CM;
  n = clampLength(n);
  lengthInput.value = String(Math.round(n * 100) / 100);
  lengthInput.classList.remove('is-invalid');
  applyLength(n);
}

lengthInput.addEventListener('change', commitLengthInput);
lengthInput.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') {
    commitLengthInput();
    lengthInput.blur();
  }
});

// ------------------------------------------------------------
// 8. 重置：恢复默认颜色 + 默认长度 + 默认按钮态 + 默认取景
// ------------------------------------------------------------
function resetAll() {
  lengthInput.value = String(DEFAULT_LENGTH_CM);
  lengthInput.classList.remove('is-invalid');
  applyFrameColor(DEFAULT_FRAME_COLOR);
  setActiveColorButton(DEFAULT_FRAME_COLOR);
  applyLength(DEFAULT_LENGTH_CM);
}

resetBtn.addEventListener('click', resetAll);

// ------------------------------------------------------------
// 9. 加载 GLB 模型
// ------------------------------------------------------------
// Draco 解码器放在项目根目录 draco/（来自 node_modules/three/examples/jsm/libs/draco/），
// 使用相对页面地址 ./draco/：Vite dev、静态预览、打包后的 dist 都能找到，不依赖外网 CDN。
const dracoLoader = new DRACOLoader();
dracoLoader.setDecoderPath('./draco/');
dracoLoader.setDecoderConfig({ type: 'wasm' }); // 优先 WASM，加载失败时 DRACOLoader 会自动回退 JS 解码器

const loader = new GLTFLoader();
loader.setDRACOLoader(dracoLoader); // 让 GLTFLoader 自动解码带 KHR_draco_mesh_compression 的 GLB
loader.load(
  MODEL_URL,
  (gltf) => {
    model = gltf.scene;
    model.position.set(0, 0, 0); // 模型原点已在底部中心（底面贴地），直接放在世界原点

    // 找出所有名为 box_frame 的材质（GLB 里按材质拆成两个图元，遍历所有 Mesh 最稳妥）
    model.traverse((obj) => {
      if (!obj.isMesh) return;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const mat of mats) {
        if (mat && mat.name === FRAME_MATERIAL_NAME) frameMaterials.push(mat);
      }
    });
    if (frameMaterials.length === 0) {
      console.warn('[护栏] 模型里没有找到材质 ' + FRAME_MATERIAL_NAME);
    }

    scene.add(model);

    // 初始状态：黑色边框 + 120cm（比例 1），并把相机/控制器对准模型中心
    applyFrameColor(state.frameColor);
    applyLength(state.lengthCm);
  },
  undefined,
  (err) => {
    console.error('[护栏] GLB 加载失败:', err);
    showBootError(
      '<p><strong>模型加载失败</strong></p>' +
      '<p>没有找到 <code>models/护栏.glb</code>，请确认文件存在，并通过 <code>npm run dev</code> 打开页面。</p>'
    );
  }
);

function showBootError(html) {
  if (!bootTip) return;
  bootTip.style.display = 'flex';
  bootTip.innerHTML = html;
}

// ------------------------------------------------------------
// 10. 渲染循环
// ------------------------------------------------------------
renderer.setAnimationLoop(() => {
  controls.update();             // 阻尼惯性需要每帧更新
  renderer.render(scene, camera);

  if (!firstFrameRendered && model) {
    firstFrameRendered = true;
    // 模型就绪并成功渲染第一帧：撤掉加载提示层，并通知页面兜底逻辑不用再报错
    window.__SCENE_READY__ = true;
    if (bootTip) bootTip.remove();
  }
});

// ------------------------------------------------------------
// 11. 自适应：3D 区域尺寸变化（窗口缩放 / 面板挤压 / 手机转屏）时同步画布与相机
// ------------------------------------------------------------
function handleResize() {
  const w = viewer.clientWidth;
  const h = viewer.clientHeight;
  if (!w || !h) return;

  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(w, h);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();

  if (model) fitCameraToModel(); // 保持模型完整可见、目标点仍在模型中心
  else renderer.render(scene, camera);
}

new ResizeObserver(handleResize).observe(viewer);
window.addEventListener('resize', handleResize);

// ------------------------------------------------------------
// 12. 验收/调试钩子（控制台里可执行 __guardrailDebug.getState() 查看当前状态）
// ------------------------------------------------------------
window.__guardrailDebug = {
  getState() {
    const box = model ? new THREE.Box3().setFromObject(model) : null;
    const size = box ? box.getSize(new THREE.Vector3()) : null;
    const materialNames = new Set();
    if (model) {
      model.traverse((o) => {
        if (!o.isMesh) return;
        (Array.isArray(o.material) ? o.material : [o.material]).forEach((m) => m && materialNames.add(m.name));
      });
    }
    return {
      ready: !!model,
      draco: true,
      decoderPath: './draco/',
      lengthCm: state.lengthCm,
      frameColor: frameMaterials[0] ? '#' + frameMaterials[0].color.getHexString() : null,
      frameMaterialCount: frameMaterials.length,
      materialNames: [...materialNames],
      scale: model ? model.scale.x : null,
      bbox: box ? { min: box.min.toArray(), max: box.max.toArray(), size: size.toArray() } : null,
      target: controls.target.toArray(),
      cameraDistance: camera.position.distanceTo(controls.target),
      activeButton: colorOptions.querySelector('.color-btn.is-active')?.textContent.trim() ?? null,
      inputValue: lengthInput.value
    };
  }
};
