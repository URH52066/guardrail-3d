// ============================================================
// 护栏花箱 · 3D 定制预览（Vite + Three.js + Draco + 参数化建模）
// 功能：
//   1. DRACOLoader 加载 Draco 压缩的 models/护栏.glb，取其材质与默认外观
//   2. 整体尺寸：长度 / 宽度 / 高度（cm），各轴独立缩放；「等比例」开启后三轴同步
//   3. 细部结构（10 项，可展开）：面板长/高/离地/厚、底座长/宽/高、圆管粗细、立柱内缩、圆弧半径
//      · 全部细部默认为原始 GLB 的实测尺寸，此时直接显示 Draco 解码后的原模型
//      · 任一细部参数改变后，按参数实时重建几何体（底座 + 弯管框架 + 中间板）
//   4. 颜色：黑 / 白 / 金预设 + 自定义边框色 + 面板颜色
//   5. 边框工艺：金属度、粗糙度；展示角度：水平旋转；一键重置
// 单位约定：1 Three.js 单位 = 1 米；输入单位 cm；X=长度、Y=高度、Z=宽度
// ============================================================

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';

// ------------------------------------------------------------
// 0. 常量配置
// ------------------------------------------------------------
const MODEL_URL = new URL('../models/护栏.glb', import.meta.url).href;

const FRAME_MATERIAL_NAME = 'box_frame';   // 边框材质名（与 Blender 里完全一致）
const BODY_MATERIAL_NAME = 'box_body';     // 中间板材质名
const DEFAULT_FRAME_COLOR = '#1a1a1a';
const DEFAULT_BODY_COLOR = '#e3ded3';
const DEFAULT_METALNESS = 0;
const DEFAULT_ROUGHNESS = 0.55;
const DEFAULT_ROTATION_DEG = 0;

// 所有尺寸规格：最小 1 mm = 0.1 cm，最大 500 cm
const MIN_CM = 0.1;
const MAX_CM = 500;

// 整体尺寸基准（对应模型原始 120 × 25 × 80.089 cm）
const BASE_CM = { length: 120, width: 25, height: 80 };
const OVERALL_KEYS = ['length', 'width', 'height'];

// 细部结构默认尺寸（由原始 GLB 顶点实测校准，单位 cm）
const DEFAULT_DETAIL_CM = {
  panelLength: 100,      // 面板长度
  panelHeight: 50,       // 面板高度
  panelClearance: 12,    // 面板离地高度
  panelThickness: 1.8,   // 面板厚度
  baseLength: 120,       // 底座长度
  baseWidth: 25,         // 底座宽度
  baseHeight: 2,         // 底座高度
  tubeDiameter: 3.3,     // 圆管粗细（直径）
  postInset: 10,         // 立柱内缩（立柱中心距底座端部的距离）
  arcRadius: 15          // 顶部圆弧半径
};
const DETAIL_KEYS = Object.keys(DEFAULT_DETAIL_CM);

// 立柱竖直段高度（底座顶面到圆弧起点，默认 2 + 61.4 + 15 + 1.65 ≈ 80.05cm）
const POST_HEIGHT_M = 0.614;

const FOV = 45;
const FIT_MARGIN = 1.18;
const NEAR = 0.05;
const FAR = 300;
const VIEW_DIR = new THREE.Vector3(1, 0.62, 1.15).normalize();

// ------------------------------------------------------------
// 1. DOM 引用
// ------------------------------------------------------------
const viewer = document.getElementById('viewer');
const bootTip = document.getElementById('boot-tip');
const uniformToggle = document.getElementById('uniform-toggle');
const detailToggle = document.getElementById('detail-toggle');
const detailParams = document.getElementById('detail-params');
const ratioValue = document.getElementById('ratio-value');
const colorOptions = document.getElementById('color-options');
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

// 用 data-dim 统一收集 13 个尺寸输入框
const dimInputs = {};
for (const input of document.querySelectorAll('.dim-input')) {
  dimInputs[input.dataset.dim] = input;
}

// ------------------------------------------------------------
// 2. 场景 / 相机 / 渲染器 / 控制器
// ------------------------------------------------------------
const scene = new THREE.Scene();
scene.background = new THREE.Color('#f5f5f5');

const camera = new THREE.PerspectiveCamera(FOV, viewer.clientWidth / Math.max(viewer.clientHeight, 1), NEAR, FAR);
camera.position.copy(VIEW_DIR).multiplyScalar(2.4);

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(viewer.clientWidth, viewer.clientHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.domElement.style.width = '100%';
renderer.domElement.style.height = '100%';
viewer.appendChild(renderer.domElement);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.06;
controls.enablePan = false;
controls.target.set(0, 0.4, 0);
controls.maxPolarAngle = Math.PI / 2;
controls.update();

// ------------------------------------------------------------
// 3. 灯光（产品展示风格）
// ------------------------------------------------------------
scene.add(new THREE.HemisphereLight(0xffffff, 0xd4d7dc, 1.15));
const keyLight = new THREE.DirectionalLight(0xffffff, 1.9);
keyLight.position.set(3, 5, 4);
scene.add(keyLight);
const fillLight = new THREE.DirectionalLight(0xffffff, 0.55);
fillLight.position.set(-4, 2.5, -3);
scene.add(fillLight);

// ------------------------------------------------------------
// 4. 状态
// ------------------------------------------------------------
const state = {
  uniform: false,
  lengthCm: BASE_CM.length,
  widthCm: BASE_CM.width,
  heightCm: BASE_CM.height,
  detailCm: { ...DEFAULT_DETAIL_CM },
  frameColor: DEFAULT_FRAME_COLOR,
  bodyColor: DEFAULT_BODY_COLOR,
  metalness: DEFAULT_METALNESS,
  roughness: DEFAULT_ROUGHNESS,
  rotationDeg: DEFAULT_ROTATION_DEG
};

let model = null;          // 根节点：同时挂 glbGroup 与 paramGroup
let glbGroup = null;       // Draco 解码后的原始 GLB 场景
let paramGroup = null;     // 按细部参数重建的几何体
let frameMaterials = [];   // 所有名为 box_frame 的材质引用
let bodyMaterials = [];    // 所有名为 box_body 的材质引用
let firstFrameRendered = false;
let paramDirty = true;

function useParametric() {
  return DETAIL_KEYS.some((k) => Math.abs(state.detailCm[k] - DEFAULT_DETAIL_CM[k]) > 1e-6);
}

function activeGeometryRoot() {
  if (!model) return null;
  return useParametric() ? paramGroup : glbGroup;
}

// ------------------------------------------------------------
// 5. 参数化几何构建：底座（圆角长条）+ 弯管框架（立柱+圆弧+顶管）+ 中间板
// ------------------------------------------------------------
// 三维圆弧曲线（用于 TubeGeometry 的 CurvePath）
class ArcCurve3 extends THREE.Curve {
  constructor(cx, cy, radius, a0, a1) {
    super();
    this.cx = cx;
    this.cy = cy;
    this.radius = radius;
    this.a0 = a0;
    this.a1 = a1;
  }
  getPoint(t, target = new THREE.Vector3()) {
    const a = this.a0 + (this.a1 - this.a0) * t;
    return target.set(this.cx + this.radius * Math.cos(a), this.cy + this.radius * Math.sin(a), 0);
  }
}

function disposeParamGroup() {
  if (!paramGroup) return;
  for (const child of paramGroup.children) {
    if (child.geometry) child.geometry.dispose();
  }
  paramGroup.clear();
}

function rebuildParamGeometry() {
  if (!paramGroup || frameMaterials.length === 0 || bodyMaterials.length === 0) return;
  disposeParamGroup();

  const d = state.detailCm;
  const m = (cm) => cm / 100; // cm -> m
  const baseL = m(d.baseLength);
  const baseW = m(d.baseWidth);
  const baseH = m(d.baseHeight);
  const tubeR = m(d.tubeDiameter) / 2;
  const inset = m(d.postInset);
  const arcR = m(d.arcRadius);
  const panelL = m(d.panelLength);
  const panelH = m(d.panelHeight);
  const panelClearance = m(d.panelClearance);
  const panelT = m(d.panelThickness);

  // 立柱中心 X：底座半长减去内缩；至少留 2mm 防止两根立柱重合
  const px = Math.max(0.002, baseL / 2 - inset);
  // 圆弧半径不能超过立柱中心距（否则两侧圆弧相交），这里只做防退化保护
  const effArcR = Math.max(0.001, Math.min(arcR, px - 0.001));
  const arcCy = baseH + POST_HEIGHT_M;
  const arcCxL = -px + effArcR;
  const arcCxR = px - effArcR;
  const topY = arcCy + effArcR;

  // 1) 底座：两端半圆的圆角长条（stadium），沿 Y 挤出 baseH
  const r = Math.min(baseW, baseL) / 2;
  const straight = Math.max(0.001, baseL - 2 * r);
  const shape = new THREE.Shape();
  shape.moveTo(-straight / 2, -r);
  shape.lineTo(straight / 2, -r);
  shape.absarc(straight / 2, 0, r, -Math.PI / 2, Math.PI / 2, false);
  shape.lineTo(-straight / 2, r);
  shape.absarc(-straight / 2, 0, r, Math.PI / 2, Math.PI * 1.5, false);
  const baseGeo = new THREE.ExtrudeGeometry(shape, { depth: baseH, bevelEnabled: false, curveSegments: 20 });
  baseGeo.rotateX(-Math.PI / 2); // 挤出方向 +Z -> +Y，底面仍在 y=0
  if (Math.abs(2 * r - baseW) > 1e-6) baseGeo.scale(1, 1, baseW / (2 * r));

  // 2) 框架：左立柱 -> 左四分之一圆弧 -> 顶部横管 -> 右四分之一圆弧 -> 右立柱
  const path = new THREE.CurvePath();
  path.add(new THREE.LineCurve3(new THREE.Vector3(-px, baseH, 0), new THREE.Vector3(-px, arcCy, 0)));
  path.add(new ArcCurve3(arcCxL, arcCy, effArcR, Math.PI, Math.PI / 2));
  path.add(new THREE.LineCurve3(new THREE.Vector3(arcCxL, topY, 0), new THREE.Vector3(arcCxR, topY, 0)));
  path.add(new ArcCurve3(arcCxR, arcCy, effArcR, Math.PI / 2, 0));
  path.add(new THREE.LineCurve3(new THREE.Vector3(px, arcCy, 0), new THREE.Vector3(px, baseH, 0)));
  const tubeGeo = new THREE.TubeGeometry(path, 180, tubeR, 16, false);

  // 3) 中间板：长方体，底面位于「面板离地高度」
  const panelGeo = new THREE.BoxGeometry(panelL, panelH, panelT);
  panelGeo.translate(0, panelClearance + panelH / 2, 0);

  paramGroup.add(
    new THREE.Mesh(baseGeo, frameMaterials[0]),
    new THREE.Mesh(tubeGeo, frameMaterials[0]),
    new THREE.Mesh(panelGeo, bodyMaterials[0])
  );
  paramDirty = false;
}

// ------------------------------------------------------------
// 6. 相机取景：始终对准当前显示模型的中心，并保证完整入镜
// ------------------------------------------------------------
const _box = new THREE.Box3();
const _sphere = new THREE.Sphere();
const _dir = new THREE.Vector3();

function fitCameraToModel() {
  const root = activeGeometryRoot();
  if (!model || !root) return;

  model.updateMatrixWorld(true);
  _box.setFromObject(root); // 只统计当前显示的那一套几何，避免隐藏几何影响包围盒
  _box.getBoundingSphere(_sphere);
  const center = _sphere.center;
  const radius = _sphere.radius;

  const vFov = THREE.MathUtils.degToRad(FOV);
  const hFov = 2 * Math.atan(Math.tan(vFov / 2) * camera.aspect);
  const distance = (radius / Math.sin(Math.min(vFov, hFov) / 2)) * FIT_MARGIN;

  _dir.copy(camera.position).sub(controls.target);
  if (_dir.lengthSq() < 1e-8) _dir.copy(VIEW_DIR);
  _dir.normalize();

  controls.target.copy(center);
  camera.position.copy(center).addScaledVector(_dir, distance);
  camera.lookAt(center);

  controls.minDistance = radius * 1.1;
  controls.maxDistance = radius * 16;
  controls.update();
}

// ------------------------------------------------------------
// 7. 尺寸参数：整体按轴缩放 + 细部实时重建
// ------------------------------------------------------------
function round2(n) {
  return Math.round(n * 100) / 100;
}

function axisScale(key) {
  return state[key + 'Cm'] / BASE_CM[key];
}

function applyModelState() {
  const parametric = useParametric();
  if (parametric && paramDirty) rebuildParamGeometry();
  if (glbGroup && paramGroup) {
    glbGroup.visible = !parametric;
    paramGroup.visible = parametric;
  }

  if (model) {
    if (state.uniform) {
      const s = axisScale('length');
      model.scale.setScalar(s);
    } else {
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

function setDimension(key, value) {
  if (OVERALL_KEYS.includes(key) && state.uniform) {
    // 等比例：按该轴反算统一系数，并同步三项整体尺寸输入框
    let s = value / BASE_CM[key];
    for (const k of OVERALL_KEYS) {
      s = Math.min(MAX_CM / BASE_CM[k], Math.max(MIN_CM / BASE_CM[k], s));
    }
    for (const k of OVERALL_KEYS) {
      state[k + 'Cm'] = round2(BASE_CM[k] * s);
      dimInputs[k].value = String(state[k + 'Cm']);
      dimInputs[k].classList.remove('is-invalid');
    }
  } else if (OVERALL_KEYS.includes(key)) {
    state[key + 'Cm'] = value;
  } else {
    state.detailCm[key] = value;
    paramDirty = true;
  }
  applyModelState();
}

// 13 个尺寸输入框统一绑定：输入中即时生效，越界标红，失焦/回车自动夹取到 0.1–500
for (const [key, input] of Object.entries(dimInputs)) {
  input.addEventListener('input', () => {
    const raw = input.value.trim();
    if (raw === '') {
      input.classList.remove('is-invalid');
      return;
    }
    const n = Number(raw);
    if (!Number.isFinite(n)) return;
    if (n < MIN_CM || n > MAX_CM) {
      input.classList.add('is-invalid');
      return;
    }
    input.classList.remove('is-invalid');
    setDimension(key, n);
  });

  function commit() {
    let n = Number(input.value);
    if (input.value.trim() === '' || !Number.isFinite(n)) {
      n = OVERALL_KEYS.includes(key) ? BASE_CM[key] : DEFAULT_DETAIL_CM[key];
    }
    n = Math.min(MAX_CM, Math.max(MIN_CM, n));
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

// 等比例开关：仅作用于整体尺寸；开启时以当前长度为基准补齐宽高
uniformToggle.addEventListener('change', () => {
  state.uniform = uniformToggle.checked;
  if (state.uniform) setDimension('length', state.lengthCm);
  else applyModelState();
});

// 细部参数折叠展开
detailToggle.addEventListener('click', () => {
  const expanded = detailToggle.getAttribute('aria-expanded') === 'true';
  detailToggle.setAttribute('aria-expanded', expanded ? 'false' : 'true');
  detailParams.hidden = expanded;
});

// ------------------------------------------------------------
// 8. 颜色与材质工艺
// ------------------------------------------------------------
function applyFrameColor(hex) {
  state.frameColor = hex;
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
// 9. 重置：恢复全部默认参数、默认颜色、默认视角
// ------------------------------------------------------------
function resetAll() {
  state.uniform = false;
  uniformToggle.checked = false;
  for (const key of [...OVERALL_KEYS, ...DETAIL_KEYS]) {
    const val = OVERALL_KEYS.includes(key) ? BASE_CM[key] : DEFAULT_DETAIL_CM[key];
    if (OVERALL_KEYS.includes(key)) state[key + 'Cm'] = val;
    else state.detailCm[key] = val;
    dimInputs[key].value = String(val);
    dimInputs[key].classList.remove('is-invalid');
  }
  paramDirty = true;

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

  camera.position.copy(controls.target).addScaledVector(VIEW_DIR, 10);
  applyModelState();
}

resetBtn.addEventListener('click', resetAll);

// ------------------------------------------------------------
// 10. 加载 GLB（Draco 解码器在本地 draco/，不依赖外网 CDN）
// ------------------------------------------------------------
const dracoLoader = new DRACOLoader();
dracoLoader.setDecoderPath('./draco/');
dracoLoader.setDecoderConfig({ type: 'wasm' });

const loader = new GLTFLoader();
loader.setDRACOLoader(dracoLoader);
loader.load(
  MODEL_URL,
  (gltf) => {
    model = new THREE.Group();
    glbGroup = gltf.scene;
    paramGroup = new THREE.Group();
    paramGroup.name = 'ParametricGuardrail';

    // 按材质名收集 GLB 里的材质引用，供原模型与参数化几何共用
    glbGroup.traverse((obj) => {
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

    model.add(glbGroup, paramGroup);
    scene.add(model);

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
// 11. 渲染循环：首帧成功后撤掉「加载中，请稍候」
// ------------------------------------------------------------
renderer.setAnimationLoop(() => {
  controls.update();
  renderer.render(scene, camera);

  if (!firstFrameRendered && model) {
    firstFrameRendered = true;
    window.__SCENE_READY__ = true;
    if (bootTip) bootTip.remove();
  }
});

// ------------------------------------------------------------
// 12. 自适应：窗口缩放 / 手机转屏 / 面板换位
// ------------------------------------------------------------
function handleResize() {
  const w = viewer.clientWidth;
  const h = viewer.clientHeight;
  if (!w || !h) return;

  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(w, h);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();

  if (model) fitCameraToModel();
  else renderer.render(scene, camera);
}

new ResizeObserver(handleResize).observe(viewer);
window.addEventListener('resize', handleResize);

// ------------------------------------------------------------
// 13. 验收/调试钩子（控制台执行 __guardrailDebug.getState()）
// ------------------------------------------------------------
window.__guardrailDebug = {
  getState() {
    const root = activeGeometryRoot();
    const box = root ? new THREE.Box3().setFromObject(root) : null;
    const size = box ? box.getSize(new THREE.Vector3()) : null;
    const materialNames = new Set();
    if (glbGroup) {
      glbGroup.traverse((o) => {
        if (!o.isMesh) return;
        (Array.isArray(o.material) ? o.material : [o.material]).forEach((m) => m && materialNames.add(m.name));
      });
    }
    return {
      ready: !!model,
      draco: true,
      decoderPath: './draco/',
      uniform: state.uniform,
      overallCm: { length: state.lengthCm, width: state.widthCm, height: state.heightCm },
      detailCm: { ...state.detailCm },
      useParametric: useParametric(),
      paramMeshCount: paramGroup ? paramGroup.children.length : 0,
      frameColor: frameMaterials[0] ? '#' + frameMaterials[0].color.getHexString() : null,
      bodyColor: bodyMaterials[0] ? '#' + bodyMaterials[0].color.getHexString() : null,
      metalness: frameMaterials[0] ? frameMaterials[0].metalness : null,
      roughness: frameMaterials[0] ? frameMaterials[0].roughness : null,
      rotationDeg: state.rotationDeg,
      scaleVec: model ? model.scale.toArray() : null,
      ratioText: ratioValue.textContent,
      materialNames: [...materialNames],
      bbox: box ? { min: box.min.toArray(), max: box.max.toArray(), size: size.toArray() } : null,
      target: controls.target.toArray(),
      cameraDistance: camera.position.distanceTo(controls.target),
      detailExpanded: detailToggle.getAttribute('aria-expanded') === 'true',
      activeButton: colorOptions.querySelector('.color-btn.is-active')?.textContent.trim() ?? null,
      loadingVisible: !!document.getElementById('boot-tip')
    };
  }
};
