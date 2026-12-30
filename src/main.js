// ============================================================
// 护栏花箱 · 3D 定制预览（Vite + Three.js + Draco）
// 功能：
//   1. DRACOLoader 加载 Draco 压缩的 models/护栏.glb，轨道控制器对准模型中心
//   2. 尺寸参数：长度 / 宽度 / 高度（cm）各自独立修改，只改变对应轴，不拉伸其它轴
//   3. 「等比例」开关：开启后，修改任意一项都会三轴同步等比缩放
//   4. 颜色：黑 / 白 / 金预设 + 自定义边框色 + 中间板颜色
//   5. 边框工艺：金属度、粗糙度；展示角度：水平旋转
//   6. 重置：一键恢复全部默认参数与默认视角
// 单位约定：1 个 Three.js 单位 = 1 米；模型坐标 X=长度、Y=高度、Z=宽度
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

const FRAME_MATERIAL_NAME = 'box_frame';   // 边框材质名（与 Blender 里完全一致）
const BODY_MATERIAL_NAME = 'box_body';     // 中间板材质名
const DEFAULT_FRAME_COLOR = '#1a1a1a';     // 默认边框色：黑色
const DEFAULT_BODY_COLOR = '#e3ded3';      // 默认中间板色：暖米白
const DEFAULT_METALNESS = 0;               // 0 ~ 1
const DEFAULT_ROUGHNESS = 0.55;            // 0 ~ 1
const DEFAULT_ROTATION_DEG = 0;            // 绕 Y 轴水平旋转角度

// 模型原始尺寸（标称 cm）：1.2m 长 × 0.25m 宽 × 0.80089m 高
// 用标称值 80cm 作为高度基准，输入 80 时 scaleY = 1（模型实际 80.089cm，误差 0.1%）
const BASE_CM = { length: 120, width: 25, height: 80 };
// 各参数允许范围（等比模式下会同时受这三项约束，保证三个输入框都不越界）
const LIMITS_CM = {
  length: [20, 800],
  width: [4, 400],
  height: [10, 600]
};
const DIM_KEYS = ['length', 'width', 'height'];

const FOV = 45;                            // 相机垂直视野角
const FIT_MARGIN = 1.18;                   // 取景余量：物体四周留约 18% 空白
const NEAR = 0.05;
const FAR = 300;
const VIEW_DIR = new THREE.Vector3(1, 0.62, 1.15).normalize(); // 初始观察方向：右前上方

// ------------------------------------------------------------
// 1. DOM 引用
// ------------------------------------------------------------
const viewer = document.getElementById('viewer');                 // 3D 画布容器
const bootTip = document.getElementById('boot-tip');              // 加载中提示层
const uniformToggle = document.getElementById('uniform-toggle');  // 等比例缩放开关
const dimInputs = {
  length: document.getElementById('length-input'),
  width: document.getElementById('width-input'),
  height: document.getElementById('height-input')
};
const ratioValue = document.getElementById('ratio-value');        // 比例读数
const colorOptions = document.getElementById('color-options');    // 预设颜色按钮组
const frameColorInput = document.getElementById('frame-color-input');
const frameColorHex = document.getElementById('frame-color-hex');
const bodyColorInput = document.getElementById('body-color-input');
const bodyColorHex = document.getElementById('body-color-hex');
const metalnessInput = document.getElementById('metalness-input');
const metalnessValue = document.getElementById('metalness-value');
const roughnessInput = document.getElementById('roughness-input');
const roughnessValue = document.getElementById('roughness-value');
const rotationInput = document.getElementById('rotation-input');
const rotationValue = document.getElementById('rotation-value');
const resetBtn = document.getElementById('reset-btn');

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
  lengthCm: BASE_CM.length,
  widthCm: BASE_CM.width,
  heightCm: BASE_CM.height,
  uniform: false,                  // 默认关闭：各尺寸独立调整
  frameColor: DEFAULT_FRAME_COLOR,
  bodyColor: DEFAULT_BODY_COLOR,
  metalness: DEFAULT_METALNESS,
  roughness: DEFAULT_ROUGHNESS,
  rotationDeg: DEFAULT_ROTATION_DEG
};

let model = null;          // GLB 根节点
let frameMaterials = [];   // 模型里所有名为 box_frame 的材质引用
let bodyMaterials = [];    // 模型里所有名为 box_body 的材质引用
let firstFrameRendered = false;

// ------------------------------------------------------------
// 5. 相机取景：始终对准模型中心，并保证模型完整入镜
// ------------------------------------------------------------
const _box = new THREE.Box3();
const _sphere = new THREE.Sphere();
const _dir = new THREE.Vector3();

function fitCameraToModel() {
  if (!model) return;

  // 用当前（已缩放/旋转的）模型世界包围盒求中心与包围球半径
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

  // 轨道控制器目标点 = 模型中心（模型尺寸变化后中心高度会变，这里每次都重新对准）
  controls.target.copy(center);
  camera.position.copy(center).addScaledVector(_dir, distance);
  camera.lookAt(center);

  // 缩放范围跟着模型大小走：最近不能穿进模型，最远别缩成一个点
  controls.minDistance = radius * 1.1;
  controls.maxDistance = radius * 16;
  controls.update();
}

// ------------------------------------------------------------
// 6. 核心：把状态应用到模型（独立轴缩放 / 等比例缩放 / 旋转）
// ------------------------------------------------------------
function round2(n) {
  return Math.round(n * 100) / 100;
}

function axisScale(key) {
  return state[key + 'Cm'] / BASE_CM[key];
}

function applyModelState() {
  if (model) {
    if (state.uniform) {
      // 等比例：三轴使用同一个缩放系数，由长度换算（等比模式下三项始终同步）
      const s = axisScale('length');
      model.scale.setScalar(s);
    } else {
      // 独立调整：X=长度、Y=高度、Z=宽度，改哪一项就只变哪一轴
      model.scale.set(axisScale('length'), axisScale('height'), axisScale('width'));
    }
    model.rotation.y = THREE.MathUtils.degToRad(state.rotationDeg);
    fitCameraToModel();
  }

  if (state.uniform) {
    ratioValue.textContent = '等比 ×' + axisScale('length').toFixed(2);
  } else {
    ratioValue.textContent =
      `长×${axisScale('length').toFixed(2)} 宽×${axisScale('width').toFixed(2)} 高×${axisScale('height').toFixed(2)}`;
  }
}

// 设置某一项尺寸：非等比只改自身；等比则反算统一系数并同步另外两项输入框
function setDimension(key, value) {
  if (state.uniform) {
    let s = value / BASE_CM[key];
    // 同时满足三轴输入范围，避免等比时某一项超出自己的上限/下限
    for (const k of DIM_KEYS) {
      const [min, max] = LIMITS_CM[k];
      s = Math.min(max / BASE_CM[k], Math.max(min / BASE_CM[k], s));
    }
    for (const k of DIM_KEYS) {
      state[k + 'Cm'] = round2(BASE_CM[k] * s);
      dimInputs[k].value = String(state[k + 'Cm']);
      dimInputs[k].classList.remove('is-invalid');
    }
  } else {
    state[key + 'Cm'] = value;
  }
  applyModelState();
}

// 给每个尺寸输入框绑定「输入中即时生效 + 失焦规范化」逻辑
for (const key of DIM_KEYS) {
  const input = dimInputs[key];
  const [min, max] = LIMITS_CM[key];

  input.addEventListener('input', () => {
    const raw = input.value.trim();
    if (raw === '') {
      input.classList.remove('is-invalid'); // 清空时不改模型，等失焦恢复默认
      return;
    }
    const n = Number(raw);
    if (!Number.isFinite(n)) return;
    if (n < min || n > max) {
      input.classList.add('is-invalid');    // 越界只标红，避免打字中途模型乱跳
      return;
    }
    input.classList.remove('is-invalid');
    setDimension(key, n);
  });

  function commit() {
    let n = Number(input.value);
    if (input.value.trim() === '' || !Number.isFinite(n)) n = BASE_CM[key];
    n = Math.min(max, Math.max(min, n));
    input.value = String(round2(n));
    input.classList.remove('is-invalid');
    setDimension(key, n);
  }

  input.addEventListener('change', commit);
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      commit();
      input.blur();
    }
  });
}

// 等比例开关：开启时以当前长度为基准补齐宽高；关闭时保持当前三个尺寸不变
uniformToggle.addEventListener('change', () => {
  state.uniform = uniformToggle.checked;
  if (state.uniform) {
    setDimension('length', state.lengthCm);
  } else {
    applyModelState();
  }
});

// ------------------------------------------------------------
// 7. 颜色与材质工艺
// ------------------------------------------------------------
function applyFrameColor(hex) {
  state.frameColor = hex;
  // 直接改材质颜色的 RGB，GPU 下一帧就生效，无需重建材质/重新编译着色器
  for (const mat of frameMaterials) mat.color.set(hex);
}

function applyBodyColor(hex) {
  state.bodyColor = hex;
  for (const mat of bodyMaterials) mat.color.set(hex);
}

function setActiveColorButton(hex) {
  const target = hex.toLowerCase();
  for (const btn of colorOptions.querySelectorAll('.color-btn')) {
    const active = btn.dataset.color.toLowerCase() === target;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-pressed', active ? 'true' : 'false');
  }
}

function syncFrameColorUI(hex) {
  frameColorInput.value = hex;
  frameColorHex.textContent = hex.toUpperCase();
  setActiveColorButton(hex);
}

// 预设按钮（事件委托：点击按钮或其内部色块/文字都能命中）
colorOptions.addEventListener('click', (event) => {
  const btn = event.target.closest('.color-btn');
  if (!btn) return;
  const hex = btn.dataset.color;
  applyFrameColor(hex);
  syncFrameColorUI(hex);
});

frameColorInput.addEventListener('input', () => {
  const hex = frameColorInput.value.toLowerCase();
  applyFrameColor(hex);
  syncFrameColorUI(hex);
});

bodyColorInput.addEventListener('input', () => {
  const hex = bodyColorInput.value.toLowerCase();
  applyBodyColor(hex);
  bodyColorHex.textContent = hex.toUpperCase();
});

function applyFinish() {
  for (const mat of frameMaterials) {
    mat.metalness = state.metalness;
    mat.roughness = state.roughness;
  }
}

metalnessInput.addEventListener('input', () => {
  state.metalness = Number(metalnessInput.value) / 100;
  metalnessValue.textContent = metalnessInput.value + '%';
  applyFinish();
});

roughnessInput.addEventListener('input', () => {
  state.roughness = Number(roughnessInput.value) / 100;
  roughnessValue.textContent = roughnessInput.value + '%';
  applyFinish();
});

rotationInput.addEventListener('input', () => {
  state.rotationDeg = Number(rotationInput.value);
  rotationValue.textContent = state.rotationDeg + '°';
  if (model) {
    model.rotation.y = THREE.MathUtils.degToRad(state.rotationDeg);
    fitCameraToModel();
  }
});

// ------------------------------------------------------------
// 8. 重置：恢复全部默认参数、默认颜色、默认视角
// ------------------------------------------------------------
function resetAll() {
  state.uniform = false;
  uniformToggle.checked = false;
  for (const key of DIM_KEYS) {
    state[key + 'Cm'] = BASE_CM[key];
    dimInputs[key].value = String(BASE_CM[key]);
    dimInputs[key].classList.remove('is-invalid');
  }

  state.frameColor = DEFAULT_FRAME_COLOR;
  state.bodyColor = DEFAULT_BODY_COLOR;
  applyFrameColor(DEFAULT_FRAME_COLOR);
  syncFrameColorUI(DEFAULT_FRAME_COLOR);
  bodyColorInput.value = DEFAULT_BODY_COLOR;
  bodyColorHex.textContent = DEFAULT_BODY_COLOR.toUpperCase();
  applyBodyColor(DEFAULT_BODY_COLOR);

  state.metalness = DEFAULT_METALNESS;
  state.roughness = DEFAULT_ROUGHNESS;
  metalnessInput.value = String(Math.round(DEFAULT_METALNESS * 100));
  metalnessValue.textContent = Math.round(DEFAULT_METALNESS * 100) + '%';
  roughnessInput.value = String(Math.round(DEFAULT_ROUGHNESS * 100));
  roughnessValue.textContent = Math.round(DEFAULT_ROUGHNESS * 100) + '%';
  applyFinish();

  state.rotationDeg = DEFAULT_ROTATION_DEG;
  rotationInput.value = String(DEFAULT_ROTATION_DEG);
  rotationValue.textContent = DEFAULT_ROTATION_DEG + '°';

  // 把观察方向拨回初始方向，再由 applyModelState 重算默认取景距离
  camera.position.copy(controls.target).addScaledVector(VIEW_DIR, 10);
  applyModelState();
}

resetBtn.addEventListener('click', resetAll);

// ------------------------------------------------------------
// 9. 加载 GLB 模型（Draco 解码器在项目根目录 draco/，不依赖外网 CDN）
// ------------------------------------------------------------
const dracoLoader = new DRACOLoader();
dracoLoader.setDecoderPath('./draco/');
dracoLoader.setDecoderConfig({ type: 'wasm' });

const loader = new GLTFLoader();
loader.setDRACOLoader(dracoLoader);
loader.load(
  MODEL_URL,
  (gltf) => {
    model = gltf.scene;
    model.position.set(0, 0, 0); // 模型原点已在底部中心（底面贴地），直接放在世界原点

    // 按材质名收集引用（GLB 里按材质拆成两个图元，遍历所有 Mesh 最稳妥）
    model.traverse((obj) => {
      if (!obj.isMesh) return;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const mat of mats) {
        if (!mat) continue;
        if (mat.name === FRAME_MATERIAL_NAME) frameMaterials.push(mat);
        if (mat.name === BODY_MATERIAL_NAME) bodyMaterials.push(mat);
      }
    });
    if (frameMaterials.length === 0) console.warn('[护栏] 未找到材质 ' + FRAME_MATERIAL_NAME);
    if (bodyMaterials.length === 0) console.warn('[护栏] 未找到材质 ' + BODY_MATERIAL_NAME);

    scene.add(model);

    // 初始状态：黑色边框 + 米白面板 + 120×25×80cm + 默认工艺
    applyFrameColor(state.frameColor);
    applyBodyColor(state.bodyColor);
    applyFinish();
    applyModelState();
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
// 10. 渲染循环：首帧成功后撤掉「加载中，请稍候」
// ------------------------------------------------------------
renderer.setAnimationLoop(() => {
  controls.update();             // 阻尼惯性需要每帧更新
  renderer.render(scene, camera);

  if (!firstFrameRendered && model) {
    firstFrameRendered = true;
    window.__SCENE_READY__ = true;
    if (bootTip) bootTip.remove();
  }
});

// ------------------------------------------------------------
// 11. 自适应：3D 区域尺寸变化（窗口缩放 / 手机转屏 / 面板换位）时同步画布与相机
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
// 12. 验收/调试钩子（控制台执行 __guardrailDebug.getState() 查看当前状态）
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
      uniform: state.uniform,
      lengthCm: state.lengthCm,
      widthCm: state.widthCm,
      heightCm: state.heightCm,
      frameColor: frameMaterials[0] ? '#' + frameMaterials[0].color.getHexString() : null,
      bodyColor: bodyMaterials[0] ? '#' + bodyMaterials[0].color.getHexString() : null,
      metalness: frameMaterials[0] ? frameMaterials[0].metalness : null,
      roughness: frameMaterials[0] ? frameMaterials[0].roughness : null,
      rotationDeg: state.rotationDeg,
      scaleVec: model ? model.scale.toArray() : null,
      scale: model ? model.scale.x : null,
      ratioText: ratioValue.textContent,
      materialNames: [...materialNames],
      bbox: box ? { min: box.min.toArray(), max: box.max.toArray(), size: size.toArray() } : null,
      target: controls.target.toArray(),
      cameraDistance: camera.position.distanceTo(controls.target),
      activeButton: colorOptions.querySelector('.color-btn.is-active')?.textContent.trim() ?? null,
      loadingVisible: !!document.getElementById('boot-tip')
    };
  }
};
