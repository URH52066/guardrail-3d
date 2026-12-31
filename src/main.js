// ============================================================
// 护栏花箱 · 3D 定制预览（Vite + Three.js + Draco + 参数化建模）
// 功能：
//   1. DRACOLoader 加载 Draco 压缩的 models/护栏.glb，取其材质与默认外观
//   2. 13 项尺寸全部支持「滑块 + 数值输入」，统一 0.1 cm（1 mm）– 500 cm
//   3. 整体尺寸各轴独立缩放；「等比例」开启后三轴同步；细部 10 项实时重建几何
//   4. 画布悬浮按钮一键开关自动旋转（OrbitControls.autoRotate）
//   5. 品牌标识：英文/中文文字（字体、字重、颜色）或上传 LOGO，按最外围轮廓尺寸（长/高 cm）绘制并贴在面板正反面
//   6. 画布悬浮按钮：正面复位（视角直达模型正面）、自动旋转
//   7. 颜色、金属度、粗糙度、透明度、水平旋转、一键重置
// 单位约定：1 Three.js 单位 = 1 米；输入单位 cm；X=长度、Y=高度、Z=宽度
// ============================================================

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { RAL_COLORS } from './ral-colors.js';

// ------------------------------------------------------------
// 0. 常量配置
// ------------------------------------------------------------
const MODEL_URL = new URL('../models/护栏.glb', import.meta.url).href;

// LOD 三档模型：由 Blender Decimate 按 20000 / 10000 / 5000 面导出并 Draco 压缩
const LOD_LEVELS = {
  high: { label: '高模', tris: 20000, url: new URL('../models/high.glb', import.meta.url).href },
  mid:  { label: '中模', tris: 10000, url: new URL('../models/mid.glb', import.meta.url).href },
  low:  { label: '低模', tris: 5000,  url: new URL('../models/low.glb', import.meta.url).href }
};
// 归一化相机距离 = 相机到模型中心距离 / 当前模型包围球半径
// 默认取景约 3.08：≤3.5 高模，3.5–6.0 中模，>6.0 低模（带 0.15 迟滞防抖）
const LOD_HIGH_MAX = 3.5;
const LOD_FAR_MIN = 6.0;
const LOD_HYSTERESIS = 0.15;
const LOD_FADE_MS = 220;

// 部件高亮颜色（选中部件时添加自发光）
const HIGHLIGHT_COLOR = new THREE.Color('#d4af37');
const HIGHLIGHT_INTENSITY = 0.38;

const FRAME_MATERIAL_NAME = 'box_frame';
const BODY_MATERIAL_NAME = 'box_body';
const DEFAULT_FRAME_COLOR = '#1a1a1a';
const DEFAULT_BODY_COLOR = '#e3ded3';
const DEFAULT_METALNESS = 0;
const DEFAULT_ROUGHNESS = 0.55;
const DEFAULT_OPACITY = 1;
const DEFAULT_ROTATION_DEG = 0;

// 所有尺寸规格：最小 1 mm = 0.1 cm，最大 500 cm
const MIN_CM = 0.1;
const MAX_CM = 500;

// 尺寸配置表：sliderMax 为滑块常用范围（输入框仍可填到 500 cm）
const DIM_SPECS = {
  // 整体尺寸
  length:          { label: '长度',     def: 120, sliderMax: 500, section: 'overall' },
  width:           { label: '宽度',     def: 25,  sliderMax: 200, section: 'overall' },
  height:          { label: '高度',     def: 80,  sliderMax: 300, section: 'overall' },
  // 细部结构：面板
  panelLength:     { label: '面板长度', def: 100, sliderMax: 300, section: 'detail', group: '面板' },
  panelHeight:     { label: '面板高度', def: 50,  sliderMax: 120, section: 'detail', group: '面板' },
  panelClearance:  { label: '面板离地', def: 12,  sliderMax: 60,  section: 'detail', group: '面板' },
  panelThickness:  { label: '面板厚度', def: 1.8, sliderMax: 15,  section: 'detail', group: '面板' },
  // 细部结构：底座
  baseLength:      { label: '底座长度', def: 120, sliderMax: 300, section: 'detail', group: '底座' },
  baseWidth:       { label: '底座宽度', def: 25,  sliderMax: 100, section: 'detail', group: '底座' },
  baseHeight:      { label: '底座高度', def: 2,   sliderMax: 30,  section: 'detail', group: '底座' },
  // 细部结构：框架
  tubeDiameter:    { label: '圆管粗细', def: 3.3, sliderMax: 15,  section: 'detail', group: '框架' },
  postInset:       { label: '立柱内缩', def: 10,  sliderMax: 30,  section: 'detail', group: '框架' },
  arcRadius:       { label: '圆弧半径', def: 15,  sliderMax: 40,  section: 'detail', group: '框架' }
};
const OVERALL_KEYS = Object.keys(DIM_SPECS).filter((k) => DIM_SPECS[k].section === 'overall');
const DETAIL_KEYS = Object.keys(DIM_SPECS).filter((k) => DIM_SPECS[k].section === 'detail');
const DETAIL_DEFAULTS = Object.fromEntries(DETAIL_KEYS.map((k) => [k, DIM_SPECS[k].def]));

const POST_HEIGHT_M = 0.614; // 立柱竖直段高度（底座顶面到圆弧起点）

const FOV = 45;
const FIT_MARGIN = 1.18;
const NEAR = 0.05;
const FAR = 300;
const VIEW_DIR = new THREE.Vector3(1, 0.62, 1.15).normalize();

// 品牌单面默认设置：lengthCm / heightCm 为字体或 LOGO 实际最外围轮廓尺寸（cm）
// 正面、背面各持一份，可以分别设置不同文字、LOGO、尺寸、位置、角度与颜色
const DEFAULT_BRAND_FACE = {
  mode: 'text',                 // 'text' | 'logo'
  en: 'MYLOVERY',
  zh: '麦浪陶陶',
  enFont: 'Montserrat',
  zhFont: 'Noto Sans SC',
  weight: 700,
  color: '#2b2b2b',
  lengthCm: 70,
  heightCm: 24,
  uniform: false,                 // 品牌长度/高度锁定当前比例
  aspect: 24 / 70,                // 等比例开启时记录的 高/长 比例
  offsetX: 0,                     // 相对面板中心水平偏移（cm）
  offsetY: 0,                     // 相对面板中心垂直偏移（cm）
  rotationDeg: 0,                 // 面板平面内旋转角（°）
  flipX: false,                   // 水平翻转
  logoColor: null                 // null = 保留上传 LOGO 原色；否则为着色 HEX
};

// 旋转磁吸：接近 0° / 90° / 180° / 270° / 360° 时自动对齐
const ROTATE_SNAP_STEP = 90;
const ROTATE_SNAP_THRESHOLD = 6;
// 位置磁吸：接近可印区域中心时自动对齐（水平/垂直独立吸合）
const CENTER_SNAP_CM = 3;

// 品牌最外围尺寸（文字 / LOGO 共用）：与尺寸参数一致的「滑块 + 数值框 + cm」
const BRAND_DIM_SPECS = {
  length: { label: '长度', def: DEFAULT_BRAND_FACE.lengthCm, panelKey: 'panelLength', maxRatio: 0.92 },
  height: { label: '高度', def: DEFAULT_BRAND_FACE.heightCm, panelKey: 'panelHeight', maxRatio: 0.88 }
};

// 正面视角方向（+Z 正对中间板正面；水平旋转时随模型一起旋转）
const FRONT_DIR = new THREE.Vector3(0, 0, 1);

// ------------------------------------------------------------
// 1. DOM 引用
// ------------------------------------------------------------
const viewer = document.getElementById('viewer');
const bootTip = document.getElementById('boot-tip');
const frontViewBtn = document.getElementById('front-view-btn');
const brandEditBtn = document.getElementById('brand-edit-btn');
const autoRotateBtn = document.getElementById('auto-rotate-btn');
const uniformToggle = document.getElementById('uniform-toggle');
const detailToggle = document.getElementById('detail-toggle');
const detailParams = document.getElementById('detail-params');
const ratioValue = document.getElementById('ratio-value');
const colorOptions = document.getElementById('color-options');
const partTabs = document.getElementById('part-tabs');
const partHint = document.getElementById('part-hint');
const lodBadge = document.getElementById('lod-badge');
const frameColorInput = document.getElementById('frame-color-input');
const frameColorHex = document.getElementById('frame-color-hex');
const bodyColorInput = document.getElementById('body-color-input');
const bodyColorHex = document.getElementById('body-color-hex');
const metalnessInput = document.getElementById('metalness-input');
const metalnessValue = document.getElementById('metalness-value');
const roughnessInput = document.getElementById('roughness-input');
const roughnessValue = document.getElementById('roughness-value');
const opacityInput = document.getElementById('opacity-input');
const opacityValue = document.getElementById('opacity-value');
const ralToggle = document.getElementById('ral-toggle');
const ralPanel = document.getElementById('ral-panel');
const ralGrid = document.getElementById('ral-grid');
const ralSearch = document.getElementById('ral-search');
const ralCount = document.getElementById('ral-count');
const ralStatus = document.getElementById('ral-status');
const importPaletteBtn = document.getElementById('import-palette-btn');
const paletteFile = document.getElementById('palette-file');
const readLocalFontsBtn = document.getElementById('read-local-fonts');
const localFontStatus = document.getElementById('local-font-status');
const rotationInput = document.getElementById('rotation-input');
const rotationValue = document.getElementById('rotation-value');
const resetBtn = document.getElementById('reset-btn');

// 品牌 DOM
const brandExpand = document.getElementById('brand-expand');
const brandContent = document.getElementById('brand-content');
const brandStatus = document.getElementById('brand-status');
const brandToggle = document.getElementById('brand-toggle');
const brandDoubleToggle = document.getElementById('brand-double-toggle');
const brandSideRow = document.getElementById('brand-side-row');
const brandSideTabs = document.getElementById('brand-side-tabs');
const brandLinkRow = document.getElementById('brand-link-row');
const brandLinkToggle = document.getElementById('brand-link-toggle');
const brandCopyFace = document.getElementById('brand-copy-face');
const brandDims = document.getElementById('brand-dims');
const brandDimHint = document.getElementById('brand-dim-hint');
const brandUniformToggle = document.getElementById('brand-uniform-toggle');
const brandEditInline = document.getElementById('brand-edit-inline');
const brandTabs = document.getElementById('brand-tabs');
const brandTextPanel = document.getElementById('brand-text-panel');
const brandLogoPanel = document.getElementById('brand-logo-panel');
const brandEnInput = document.getElementById('brand-en');
const brandZhInput = document.getElementById('brand-zh');
const brandEnFont = document.getElementById('brand-en-font');
const brandZhFont = document.getElementById('brand-zh-font');
const brandWeightChips = document.getElementById('brand-weight-chips');
const brandColorInput = document.getElementById('brand-color-input');
const brandColorHex = document.getElementById('brand-color-hex');
const logoDropzone = document.getElementById('logo-dropzone');
const logoFile = document.getElementById('logo-file');
const logoPreview = document.getElementById('logo-preview');
const logoPreviewImg = document.getElementById('logo-preview-img');
const logoClear = document.getElementById('logo-clear');
const logoColorInput = document.getElementById('logo-color-input');
const logoColorHex = document.getElementById('logo-color-hex');
const logoColorReset = document.getElementById('logo-color-reset');

// PS 风格画布编辑层 DOM
const brandEditor = document.getElementById('brand-editor');
const brandEditorSvg = document.getElementById('brand-editor-svg');
const brandEditorTip = brandEditor.querySelector('.brand-editor__tip');
const brandTipDefaultText = brandEditorTip ? brandEditorTip.textContent : '';
const brandEditorToolbar = document.getElementById('brand-editor-toolbar');
const beUndoBtn = document.getElementById('be-undo');
const beRedoBtn = document.getElementById('be-redo');
const beResetBtn = document.getElementById('be-reset');
const beFlipBtn = document.getElementById('be-flip');
const beCenterBtn = document.getElementById('be-center');
const beCancelBtn = document.getElementById('be-cancel');
const beDoneBtn = document.getElementById('be-done');
let editingBrand = false;

// ------------------------------------------------------------
// 2. 生成 13 行「滑块 + 数值输入」控件
// ------------------------------------------------------------
const dimRows = {};
function round2(n) {
  return Math.round(n * 100) / 100;
}

function buildDimRows() {
  const containers = {
    overall: document.getElementById('overall-dims'),
    detail: document.getElementById('detail-dims')
  };

  let lastGroup = null;
  for (const [key, spec] of Object.entries(DIM_SPECS)) {
    if (spec.group && spec.group !== lastGroup) {
      lastGroup = spec.group;
      const sub = document.createElement('p');
      sub.className = 'detail-sub';
      sub.textContent = spec.group;
      containers.detail.appendChild(sub);
    }

    const row = document.createElement('div');
    row.className = 'dim-row';
    row.innerHTML =
      `<label class="dim-row__label" for="${key}-input">${spec.label}</label>` +
      `<input class="dim-row__range" type="range" min="${MIN_CM}" max="${spec.sliderMax}" step="0.1" value="${spec.def}" aria-label="${spec.label}滑块" />` +
      `<input id="${key}-input" class="dim-row__input dim-input" data-dim="${key}" type="number" value="${spec.def}" min="${MIN_CM}" max="${MAX_CM}" step="0.1" inputmode="decimal" autocomplete="off" />` +
      `<span class="dim-row__unit">cm</span>`;
    containers[spec.section].appendChild(row);

    const range = row.querySelector('.dim-row__range');
    const input = row.querySelector('.dim-row__input');
    dimRows[key] = { row, range, input, spec };
    syncDimRow(key, spec.def);

    // 滑块拖动：即时同步数值框并驱动模型
    range.addEventListener('input', () => {
      const v = Number(range.value);
      input.value = String(round2(v));
      input.classList.remove('is-invalid');
      row.classList.add('is-active');
      setDimension(key, v);
    });
    range.addEventListener('pointerdown', () => row.classList.add('is-active'));
    range.addEventListener('pointerup', () => row.classList.remove('is-active'));
    range.addEventListener('blur', () => row.classList.remove('is-active'));

    // 数值输入：即时生效（0.1–500 cm），越界标红，失焦/回车夹取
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
      syncDimSlider(key, n);
      setDimension(key, n);
    });

    function commit() {
      let n = Number(input.value);
      if (input.value.trim() === '' || !Number.isFinite(n)) n = spec.def;
      n = Math.min(MAX_CM, Math.max(MIN_CM, n));
      input.value = String(round2(n));
      input.classList.remove('is-invalid');
      syncDimRow(key, n);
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
}

function syncDimSlider(key, value) {
  const entry = dimRows[key];
  if (!entry) return;
  const v = Math.min(entry.spec.sliderMax, Math.max(MIN_CM, value));
  entry.range.value = String(v);
  const pct = ((v - MIN_CM) / (entry.spec.sliderMax - MIN_CM)) * 100;
  entry.range.style.setProperty('--pct', pct.toFixed(2) + '%');
}

function syncDimRow(key, value) {
  const entry = dimRows[key];
  if (!entry) return;
  entry.input.value = String(round2(value));
  entry.input.classList.remove('is-invalid');
  syncDimSlider(key, value);
}

buildDimRows(); // 生成 13 行「滑块 + 数值输入」控件并绑定事件

// ------------------------------------------------------------
// 2b. 品牌最外围尺寸：长度 / 高度（滑块 + 数值输入 + cm）
// ------------------------------------------------------------
const brandDimRows = {};
let lastBrandBBoxPx = null;

function brandDimMax(key) {
  const spec = BRAND_DIM_SPECS[key];
  return Math.max(MIN_CM, round2(state.detailCm[spec.panelKey] * spec.maxRatio));
}

function syncBrandDimSlider(key, value) {
  const entry = brandDimRows[key];
  if (!entry) return;
  const max = brandDimMax(key);
  const v = Math.min(max, Math.max(MIN_CM, value));
  entry.range.value = String(v);
  entry.range.style.setProperty('--pct', (((v - MIN_CM) / (max - MIN_CM)) * 100).toFixed(2) + '%');
}

function syncBrandDimRow(key, value) {
  const entry = brandDimRows[key];
  if (!entry) return;
  const max = brandDimMax(key);
  const v = Math.min(max, Math.max(MIN_CM, value));
  entry.range.max = String(max);
  entry.input.max = String(max);
  entry.input.value = String(round2(v));
  entry.input.classList.remove('is-invalid');
  syncBrandDimSlider(key, v);
}

// 面板尺寸变化时，同步品牌尺寸上限并夹取当前值，保证标识始终落在面板内
function syncBrandDimLimits() {
  if (state.brand.uniform) {
    const aspect = state.brand.aspect || state.brand.heightCm / state.brand.lengthCm;
    let L = Math.max(MIN_CM, state.brand.lengthCm);
    let H = L * aspect;
    const f = Math.min(1, brandDimMax('length') / L, brandDimMax('height') / Math.max(H, 1e-6));
    state.brand.lengthCm = round2(Math.max(MIN_CM, L * f));
    state.brand.heightCm = round2(Math.max(MIN_CM, H * f));
    state.brand.aspect = state.brand.heightCm / state.brand.lengthCm;
  } else {
    for (const key of Object.keys(BRAND_DIM_SPECS)) {
      const max = brandDimMax(key);
      const v = Math.min(max, Math.max(MIN_CM, state.brand[key + 'Cm']));
      state.brand[key + 'Cm'] = round2(v);
    }
  }
  syncBrandDimRow('length', state.brand.lengthCm);
  syncBrandDimRow('height', state.brand.heightCm);
  if (brandDimHint) {
    brandDimHint.textContent =
      `数值对应字体/LOGO 实际最外围轮廓，当前上限 长 ${brandDimMax('length')} cm × 高 ${brandDimMax('height')} cm`;
  }
}

function setBrandDimensionPair(lengthCm, heightCm) {
  let L = Math.min(brandDimMax('length'), Math.max(MIN_CM, lengthCm));
  let H = Math.min(brandDimMax('height'), Math.max(MIN_CM, heightCm));
  if (state.brand.uniform) {
    const aspect = state.brand.aspect || state.brand.heightCm / state.brand.lengthCm;
    if (Math.abs(lengthCm - state.brand.lengthCm) >= Math.abs(heightCm - state.brand.heightCm)) H = L * aspect;
    else L = H / aspect;
    const f = Math.min(1, brandDimMax('length') / Math.max(L, 1e-6), brandDimMax('height') / Math.max(H, 1e-6));
    L *= f;
    H *= f;
  }
  state.brand.lengthCm = round2(Math.max(MIN_CM, L));
  state.brand.heightCm = round2(Math.max(MIN_CM, H));
  if (state.brand.uniform) state.brand.aspect = state.brand.heightCm / state.brand.lengthCm;
  syncBrandDimRow('length', state.brand.lengthCm);
  syncBrandDimRow('height', state.brand.heightCm);
  updateBrandGeometry();
}

function setBrandDimension(key, value) {
  const aspect = state.brand.aspect || state.brand.heightCm / state.brand.lengthCm;
  if (state.brand.uniform) {
    if (key === 'length') setBrandDimensionPair(value, value * aspect);
    else setBrandDimensionPair(value / aspect, value);
  } else {
    state.brand[key + 'Cm'] = round2(value);
    syncBrandDimRow(key, value);
    updateBrandGeometry(); // 平面尺寸变化会触发最外围纹理重绘
  }
}

function buildBrandDimRows() {
  for (const [key, spec] of Object.entries(BRAND_DIM_SPECS)) {
    const row = document.createElement('div');
    row.className = 'dim-row';
    row.dataset.brandRow = key;
    row.innerHTML =
      `<label class="dim-row__label" for="brand-${key}-input">${spec.label}</label>` +
      `<input class="dim-row__range" type="range" min="${MIN_CM}" max="${spec.def}" step="0.1" value="${spec.def}" aria-label="品牌${spec.label}滑块" />` +
      `<input id="brand-${key}-input" class="dim-row__input" data-brand-dim="${key}" type="number" value="${spec.def}" min="${MIN_CM}" max="${spec.def}" step="0.1" inputmode="decimal" autocomplete="off" />` +
      `<span class="dim-row__unit">cm</span>`;
    brandDims.appendChild(row);

    const range = row.querySelector('.dim-row__range');
    const input = row.querySelector('.dim-row__input');
    brandDimRows[key] = { row, range, input, spec };

    range.addEventListener('input', () => {
      const v = Number(range.value);
      input.value = String(round2(v));
      input.classList.remove('is-invalid');
      row.classList.add('is-active');
      setBrandDimension(key, v);
    });
    range.addEventListener('pointerdown', () => row.classList.add('is-active'));
    range.addEventListener('pointerup', () => row.classList.remove('is-active'));
    range.addEventListener('blur', () => row.classList.remove('is-active'));

    input.addEventListener('input', () => {
      const raw = input.value.trim();
      if (raw === '') {
        input.classList.remove('is-invalid');
        return;
      }
      const n = Number(raw);
      if (!Number.isFinite(n)) return;
      const max = brandDimMax(key);
      if (n < MIN_CM || n > max) {
        input.classList.add('is-invalid');
        return;
      }
      input.classList.remove('is-invalid');
      syncBrandDimRow(key, n);
      setBrandDimension(key, n);
    });

    function commit() {
      let n = Number(input.value);
      if (input.value.trim() === '' || !Number.isFinite(n)) n = spec.def;
      syncBrandDimRow(key, n);
      setBrandDimension(key, state.brand[key + 'Cm']);
    }
    input.addEventListener('change', commit);
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        commit();
        input.blur();
      }
    });
  }
}
buildBrandDimRows();

// ------------------------------------------------------------
// 3. 场景 / 相机 / 渲染器 / 控制器
// ------------------------------------------------------------
const scene = new THREE.Scene();
scene.background = new THREE.Color('#f5f5f5');

const camera = new THREE.PerspectiveCamera(FOV, viewer.clientWidth / Math.max(viewer.clientHeight, 1), NEAR, FAR);
camera.position.copy(VIEW_DIR).multiplyScalar(2.4);

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(viewer.clientWidth, viewer.clientHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.shadowMap.enabled = true;                  // 开启实时阴影，让产品与地面产生真实光影
renderer.shadowMap.type = THREE.PCFSoftShadowMap;   // 软阴影，边缘柔和自然
renderer.domElement.style.width = '100%';
renderer.domElement.style.height = '100%';
viewer.appendChild(renderer.domElement);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.06;
controls.enablePan = false;
controls.target.set(0, 0.4, 0);
controls.maxPolarAngle = Math.PI / 2;
controls.autoRotateSpeed = 2.5;
controls.update();

// 环境光 + 主光（投射软阴影）+ 补光 + 轮廓光，构成产品级影棚布光
scene.add(new THREE.HemisphereLight(0xffffff, 0xd4d7dc, 1.05));

const keyLight = new THREE.DirectionalLight(0xfff8ee, 2.0);
keyLight.position.set(3, 5.5, 4);
keyLight.castShadow = true;
keyLight.shadow.mapSize.set(2048, 2048);
keyLight.shadow.camera.left = -3;
keyLight.shadow.camera.right = 3;
keyLight.shadow.camera.top = 3;
keyLight.shadow.camera.bottom = -3;
keyLight.shadow.camera.near = 0.5;
keyLight.shadow.camera.far = 16;
keyLight.shadow.bias = -0.0004;
keyLight.shadow.normalBias = 0.015;
keyLight.shadow.radius = 4;
scene.add(keyLight);

const fillLight = new THREE.DirectionalLight(0xffffff, 0.5);
fillLight.position.set(-4, 2.5, -3);
scene.add(fillLight);

const rimLight = new THREE.DirectionalLight(0xdce6f5, 0.65); // 冷色轮廓光，勾出金属边缘
rimLight.position.set(-2, 3, -4);
scene.add(rimLight);

// 地面接影层：只在有阴影处显色，背景仍保持 #f5f5f5
const shadowGround = new THREE.Mesh(
  new THREE.PlaneGeometry(30, 30),
  new THREE.ShadowMaterial({ opacity: 0.22 })
);
shadowGround.rotation.x = -Math.PI / 2;
shadowGround.position.y = -0.001;
shadowGround.receiveShadow = true;
scene.add(shadowGround);

// 柔和接触阴影贴片：让底座落地感更扎实（径向渐变透明贴图）
function makeContactShadow() {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(128, 128, 8, 128, 128, 126);
  g.addColorStop(0, 'rgba(35, 38, 44, 0.20)');
  g.addColorStop(0.55, 'rgba(35, 38, 44, 0.08)');
  g.addColorStop(1, 'rgba(35, 38, 44, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 256);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
const contactShadow = new THREE.Mesh(
  new THREE.PlaneGeometry(1.9, 0.9),
  new THREE.MeshBasicMaterial({ map: makeContactShadow(), transparent: true, depthWrite: false, toneMapped: false })
);
contactShadow.rotation.x = -Math.PI / 2;
contactShadow.position.y = -0.002;
scene.add(contactShadow);

// ------------------------------------------------------------
// 4. 状态
// ------------------------------------------------------------
const state = {
  uniform: false,
  autoRotate: false,
  lengthCm: DIM_SPECS.length.def,
  widthCm: DIM_SPECS.width.def,
  heightCm: DIM_SPECS.height.def,
  detailCm: { ...DETAIL_DEFAULTS },
  frameColor: DEFAULT_FRAME_COLOR,
  bodyColor: DEFAULT_BODY_COLOR,
  metalness: DEFAULT_METALNESS,
  roughness: DEFAULT_ROUGHNESS,
  opacity: DEFAULT_OPACITY,
  rotationDeg: DEFAULT_ROTATION_DEG,
  selectedPart: 'frame',           // 当前选中部件：'frame' 边框/底座 | 'body' 面板
  palette: RAL_COLORS.map((c) => ({ ...c })), // 内置 RAL 色卡 + 用户导入的色卡
  // 正反面各一份独立配置；state.brand 始终指向当前编辑面的那份
  brandFaces: {
    front: { ...DEFAULT_BRAND_FACE },
    back: { ...DEFAULT_BRAND_FACE }
  },
  brandSide: 'front',
  brandShared: { visible: false, doubleSided: true, linkMove: false },
  brand: null
};
state.brand = state.brandFaces.front;

let model = null;          // 根节点：挂 glbGroup、paramGroup、brandGroup
let glbGroup = null;       // 当前 LOD 场景的容器（同一时刻只保留一档，切换时释放旧模型）
let paramGroup = null;
let frameMaterials = [];   // 当前生效 LOD 场景的边框材质
let bodyMaterials = [];    // 当前生效 LOD 场景的面板材质
let paramFrameMaterial = null; // 参数化重建专用材质（与 LOD 材质分离，避免切换 LOD 时被释放）
let paramBodyMaterial = null;
let firstFrameRendered = false;
let paramDirty = true;
let baseModelRadius = 0;   // 基准模型包围球半径（用于归一化相机距离判断 LOD）

// LOD 运行态：记录当前档位、加载中档位、淡化过渡与资源释放统计
const lodState = {
  active: null,
  desired: 'high',
  loading: null,
  norm: 3,
  token: 0,
  scene: null,
  fade: null,
  loadedScenes: 0,
  disposedScenes: 0,
  disposedResources: 0,
  currentTris: 0
};

// 品牌相关运行态：正反面各自拥有 pivot / 平面 / 材质 / 纹理
let brandGroup = null;
let brandFrontPivot = null;
let brandBackPivot = null;
let brandFront = null;
let brandBack = null;
const brandMaterials = { front: null, back: null };
const brandTextures = { front: null, back: null };
const faceLogos = {
  front: { image: null, originalSrc: '', processedCanvas: null, processedKey: '' },
  back: { image: null, originalSrc: '', processedCanvas: null, processedKey: '' }
};
let logoImage = null;          // 当前编辑面的 LOGO 图（切换面时同步）
let logoOriginalSrc = '';
let processedLogoCanvas = null;
let processedLogoKey = '';
let lastBrandPlaneKey = '';

function useParametric() {
  return DETAIL_KEYS.some((k) => Math.abs(state.detailCm[k] - DETAIL_DEFAULTS[k]) > 1e-6);
}

function activeGeometryRoot() {
  if (!model) return null;
  return useParametric() ? paramGroup : glbGroup;
}

// ------------------------------------------------------------
// 5. 参数化几何构建：底座 + 弯管框架 + 中间板
// ------------------------------------------------------------
class ArcCurve3 extends THREE.Curve {
  constructor(cx, cy, radius, a0, a1) {
    super();
    Object.assign(this, { cx, cy, radius, a0, a1 });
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

// 参数化几何专用材质：与 LOD 场景材质解耦，切换/释放 LOD 时不会影响参数化模式
function ensureParamMaterials() {
  if (!paramFrameMaterial) {
    paramFrameMaterial = new THREE.MeshStandardMaterial({ name: FRAME_MATERIAL_NAME, metalness: state.metalness, roughness: state.roughness });
    paramBodyMaterial = new THREE.MeshStandardMaterial({ name: BODY_MATERIAL_NAME, metalness: state.metalness, roughness: state.roughness });
    paramFrameMaterial.color.set(state.frameColor);
    paramBodyMaterial.color.set(state.bodyColor);
  }
  return { frame: paramFrameMaterial, body: paramBodyMaterial };
}

function rebuildParamGeometry() {
  if (!paramGroup) return;
  ensureParamMaterials();
  disposeParamGroup();

  const d = state.detailCm;
  const m = (cm) => cm / 100;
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

  const px = Math.max(0.002, baseL / 2 - inset);
  const effArcR = Math.max(0.001, Math.min(arcR, px - 0.001));
  const arcCy = baseH + POST_HEIGHT_M;
  const arcCxL = -px + effArcR;
  const arcCxR = px - effArcR;
  const topY = arcCy + effArcR;

  // 1) 底座：两端半圆的圆角长条，沿 Y 挤出 baseH
  const r = Math.min(baseW, baseL) / 2;
  const straight = Math.max(0.001, baseL - 2 * r);
  const shape = new THREE.Shape();
  shape.moveTo(-straight / 2, -r);
  shape.lineTo(straight / 2, -r);
  shape.absarc(straight / 2, 0, r, -Math.PI / 2, Math.PI / 2, false);
  shape.lineTo(-straight / 2, r);
  shape.absarc(-straight / 2, 0, r, Math.PI / 2, Math.PI * 1.5, false);
  const baseGeo = new THREE.ExtrudeGeometry(shape, { depth: baseH, bevelEnabled: false, curveSegments: 20 });
  baseGeo.rotateX(-Math.PI / 2);
  if (Math.abs(2 * r - baseW) > 1e-6) baseGeo.scale(1, 1, baseW / (2 * r));

  // 2) 框架：立柱 + 两个四分之一圆弧 + 顶部横管
  const path = new THREE.CurvePath();
  path.add(new THREE.LineCurve3(new THREE.Vector3(-px, baseH, 0), new THREE.Vector3(-px, arcCy, 0)));
  path.add(new ArcCurve3(arcCxL, arcCy, effArcR, Math.PI, Math.PI / 2));
  path.add(new THREE.LineCurve3(new THREE.Vector3(arcCxL, topY, 0), new THREE.Vector3(arcCxR, topY, 0)));
  path.add(new ArcCurve3(arcCxR, arcCy, effArcR, Math.PI / 2, 0));
  path.add(new THREE.LineCurve3(new THREE.Vector3(px, arcCy, 0), new THREE.Vector3(px, baseH, 0)));
  const tubeGeo = new THREE.TubeGeometry(path, 180, tubeR, 16, false);

  // 3) 中间板
  const panelGeo = new THREE.BoxGeometry(panelL, panelH, panelT);
  panelGeo.translate(0, panelClearance + panelH / 2, 0);

  const meshes = [
    new THREE.Mesh(baseGeo, paramFrameMaterial),
    new THREE.Mesh(tubeGeo, paramFrameMaterial),
    new THREE.Mesh(panelGeo, paramBodyMaterial)
  ];
  for (const mesh of meshes) {
    mesh.castShadow = true;
    mesh.receiveShadow = true;
  }
  paramGroup.add(...meshes);
  paramDirty = false;
}

// ------------------------------------------------------------
// 6. 品牌纹理：把文字或 LOGO 绘制到 CanvasTexture，正反面各自独立
// ------------------------------------------------------------
const OTHER_SIDE = (side) => (side === 'front' ? 'back' : 'front');
const activeSide = () => state.brandSide;
const activeBrandPivot = () => (state.brandSide === 'front' ? brandFrontPivot : brandBackPivot);
const activeBrandPlane = () => (state.brandSide === 'front' ? brandFront : brandBack);
const brandPivotOf = (side) => (side === 'front' ? brandFrontPivot : brandBackPivot);

// 当前编辑面的 LOGO 运行态与 faceLogos[side] 同步
function saveActiveLogoRefs() {
  const f = faceLogos[state.brandSide];
  f.image = logoImage;
  f.originalSrc = logoOriginalSrc;
  f.processedCanvas = processedLogoCanvas;
  f.processedKey = processedLogoKey;
}
function syncActiveLogoRefs() {
  const f = faceLogos[state.brandSide];
  logoImage = f.image;
  logoOriginalSrc = f.originalSrc;
  processedLogoCanvas = f.processedCanvas;
  processedLogoKey = f.processedKey;
}

// 品牌贴片平面尺寸 = 当前面设定的最外围轮廓尺寸（cm → m）
function brandPlaneSize(side = activeSide()) {
  const d = state.detailCm;
  const b = state.brandFaces[side];
  return {
    w: b.lengthCm / 100,
    h: b.heightCm / 100,
    y: (d.panelClearance + d.panelHeight / 2) / 100,
    z: (d.panelThickness / 100) / 2 + 0.002
  };
}

function updateBrandGeometry() {
  if (!brandGroup || !brandFront || !brandBack) return;
  syncBrandDimLimits();
  const pf = brandPlaneSize('front');
  const pb = brandPlaneSize('back');
  const key = [pf.w, pf.h, pb.w, pb.h, pf.y, pf.z].map((v) => v.toFixed(5)).join('|');
  if (key !== lastBrandPlaneKey) {
    lastBrandPlaneKey = key;
    brandFront.geometry.dispose();
    brandBack.geometry.dispose();
    brandFront.geometry = new THREE.PlaneGeometry(pf.w, pf.h);
    brandBack.geometry = new THREE.PlaneGeometry(pb.w, pb.h);
    brandFront.position.set(0, 0, pf.z);
    brandBack.position.set(0, 0, -pb.z);
    brandBack.rotation.y = Math.PI;
    renderBrandTexture('front');
    renderBrandTexture('back');
  }
  applyBrandPlacement();
}

// 位置 / 旋转 / 翻转由各自 pivot 承载，默认互不影响
function applyBrandPlacement() {
  if (!brandGroup || !brandFrontPivot || !brandBackPivot) return;
  const baseY = brandPlaneSize('front').y;
  clampBrandOffsets();
  for (const side of ['front', 'back']) {
    const b = state.brandFaces[side];
    const pivot = brandPivotOf(side);
    pivot.position.set(b.offsetX / 100, baseY + b.offsetY / 100, 0);
    pivot.rotation.z = THREE.MathUtils.degToRad(b.rotationDeg);
    pivot.scale.x = b.flipX ? -1 : 1;
  }
  brandGroup.visible = state.brandShared.visible;
  brandFront.visible = true;
  brandBack.visible = !!state.brandShared.doubleSided;
}

function clampBrandOffsets() {
  const d = state.detailCm;
  const maxX = d.panelLength / 2;
  const maxY = d.panelHeight / 2;
  for (const side of ['front', 'back']) {
    const b = state.brandFaces[side];
    b.offsetX = round2(Math.min(maxX, Math.max(-maxX, b.offsetX)));
    b.offsetY = round2(Math.min(maxY, Math.max(-maxY, b.offsetY)));
  }
}

function fitText(ctx, text, fontFamily, weight, maxWidth, baseSize) {
  let size = baseSize;
  ctx.font = `${weight} ${size}px ${fontFamily}`;
  while (ctx.measureText(text).width > maxWidth && size > 8) {
    size -= 2;
    ctx.font = `${weight} ${size}px ${fontFamily}`;
  }
  return size;
}

// 测量画布上非透明像素的紧包围盒，即字体/LOGO 实际最外围轮廓
function measureContentBounds(ctx, W, H) {
  const data = ctx.getImageData(0, 0, W, H).data;
  let minX = W, minY = H, maxX = -1, maxY = -1;
  for (let y = 0; y < H; y++) {
    const row = y * W * 4;
    for (let x = 0; x < W; x++) {
      if (data[row + x * 4 + 3] > 8) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < minX || maxY < minY) return { x: 0, y: 0, w: W, h: H };
  return { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
}

// 按 LOGO 颜色生成着色图：保留原图 alpha 通道，把非透明像素替换为目标色（每面独立缓存）
function getProcessedLogoImage(side = activeSide()) {
  const rec = faceLogos[side];
  const img = rec.image;
  if (!img) return null;
  const color = state.brandFaces[side].logoColor;
  if (!color) return img;
  const key = img.src + '|' + color;
  if (rec.processedCanvas && rec.processedKey === key) return rec.processedCanvas;
  const c = document.createElement('canvas');
  c.width = img.naturalWidth || img.width;
  c.height = img.naturalHeight || img.height;
  const ctx = c.getContext('2d');
  ctx.drawImage(img, 0, 0, c.width, c.height);
  ctx.globalCompositeOperation = 'source-in';
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, c.width, c.height);
  if (side === activeSide()) {
    processedLogoCanvas = c;
    processedLogoKey = key;
  }
  rec.processedCanvas = c;
  rec.processedKey = key;
  return c;
}

function renderBrandTexture(side = activeSide()) {
  const mat = brandMaterials[side];
  if (!mat) return;
  const b = state.brandFaces[side];
  const sideLogo = faceLogos[side].image;

  // 第一步：在较大的透明画布上按原比例绘制文字或 LOGO
  const SRC_W = 1200;
  const SRC_H = 800;
  const src = document.createElement('canvas');
  src.width = SRC_W;
  src.height = SRC_H;
  const sctx = src.getContext('2d', { willReadFrequently: true });
  sctx.clearRect(0, 0, SRC_W, SRC_H);

  if (b.mode === 'logo' && sideLogo) {
    const img = getProcessedLogoImage(side);
    const ratio = Math.min((SRC_W * 0.9) / img.width, (SRC_H * 0.9) / img.height);
    const dw = img.width * ratio;
    const dh = img.height * ratio;
    sctx.drawImage(img, (SRC_W - dw) / 2, (SRC_H - dh) / 2, dw, dh);
  } else {
    const en = b.en.trim();
    const zh = b.zh.trim();
    const enFamily = `"${b.enFont}", "Montserrat", Arial, sans-serif`;
    const zhFamily = `"${b.zhFont}", "Noto Sans SC", "Microsoft YaHei", sans-serif`;
    sctx.fillStyle = b.color;
    sctx.textAlign = 'center';
    sctx.textBaseline = 'middle';

    if (en && zh) {
      const enSize = fitText(sctx, en, enFamily, b.weight, SRC_W * 0.9, SRC_H * 0.30);
      const zhSize = fitText(sctx, zh, zhFamily, b.weight, SRC_W * 0.9, SRC_H * 0.22);
      const gap = SRC_H * 0.07;
      const top = (SRC_H - (enSize + gap + zhSize)) / 2;
      sctx.fillText(en, SRC_W / 2, top + enSize / 2);
      sctx.save();
      sctx.globalAlpha = 0.35;
      sctx.fillRect(SRC_W * 0.44, top + enSize + gap * 0.42, SRC_W * 0.12, Math.max(2, SRC_H * 0.007));
      sctx.restore();
      sctx.fillText(zh, SRC_W / 2, top + enSize + gap + zhSize / 2);
    } else if (en) {
      fitText(sctx, en, enFamily, b.weight, SRC_W * 0.9, SRC_H * 0.42);
      sctx.fillText(en, SRC_W / 2, SRC_H / 2);
    } else if (zh) {
      fitText(sctx, zh, zhFamily, b.weight, SRC_W * 0.9, SRC_H * 0.42);
      sctx.fillText(zh, SRC_W / 2, SRC_H / 2);
    }
  }

  // 第二步：裁掉透明边距，得到最外围轮廓
  const bounds = measureContentBounds(sctx, SRC_W, SRC_H);

  // 第三步：把最外围轮廓完整铺满目标画布（目标宽高比 = 长度 / 高度）
  const ratioWH = Math.max(MIN_CM, b.lengthCm) / Math.max(MIN_CM, b.heightCm);
  let W = 1024;
  let H = Math.round(W / ratioWH);
  if (H > 2048) {
    H = 2048;
    W = Math.round(H * ratioWH);
  }
  H = Math.max(64, H);
  W = Math.max(64, W);

  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, W, H);
  const inset = 1; // 留 1px 防止边缘抗锯齿被裁
  ctx.drawImage(src, bounds.x, bounds.y, bounds.w, bounds.h, inset, inset, W - inset * 2, H - inset * 2);

  if (brandTextures[side]) brandTextures[side].dispose();
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  brandTextures[side] = tex;
  mat.map = tex;
  mat.needsUpdate = true;
  if (side === activeSide()) lastBrandBBoxPx = { ...bounds, srcWidth: SRC_W, srcHeight: SRC_H };
}

function makeBrandMaterial() {
  return new THREE.MeshBasicMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.FrontSide,
    toneMapped: false,
    polygonOffset: true,
    polygonOffsetFactor: -2
  });
}

function setupBrandGroup() {
  brandMaterials.front = makeBrandMaterial();
  brandMaterials.back = makeBrandMaterial();
  brandFront = new THREE.Mesh(new THREE.PlaneGeometry(DEFAULT_BRAND_FACE.lengthCm / 100, DEFAULT_BRAND_FACE.heightCm / 100), brandMaterials.front);
  brandBack = new THREE.Mesh(new THREE.PlaneGeometry(DEFAULT_BRAND_FACE.lengthCm / 100, DEFAULT_BRAND_FACE.heightCm / 100), brandMaterials.back);
  brandFront.name = 'BrandFront';
  brandBack.name = 'BrandBack';
  brandBack.rotation.y = Math.PI;

  brandFrontPivot = new THREE.Group();
  brandFrontPivot.name = 'BrandFrontPivot';
  brandFrontPivot.add(brandFront);
  brandBackPivot = new THREE.Group();
  brandBackPivot.name = 'BrandBackPivot';
  brandBackPivot.add(brandBack);

  brandGroup = new THREE.Group();
  brandGroup.name = 'BrandDecal';
  brandGroup.add(brandFrontPivot, brandBackPivot);
  brandGroup.visible = state.brandShared.visible;
  model.add(brandGroup);
  lastBrandPlaneKey = '';
  updateBrandGeometry();
}

function syncBrandUI() {
  const b = state.brand;
  const shared = state.brandShared;
  brandToggle.checked = shared.visible;
  brandStatus.textContent = shared.visible ? (shared.doubleSided ? '双面已启用' : '已启用') : '未启用';
  brandEnInput.value = b.en;
  brandZhInput.value = b.zh;
  brandEnFont.value = b.enFont;
  brandZhFont.value = b.zhFont;
  brandColorInput.value = b.color;
  brandColorHex.textContent = b.color.toUpperCase();
  brandUniformToggle.checked = b.uniform;
  brandDoubleToggle.checked = !!shared.doubleSided;
  brandLinkToggle.checked = !!shared.linkMove;
  brandSideRow.hidden = !shared.doubleSided;
  brandLinkRow.hidden = !shared.doubleSided;
  brandCopyFace.hidden = !shared.doubleSided;
  for (const tab of brandSideTabs.querySelectorAll('.tab')) {
    const active = tab.dataset.side === state.brandSide;
    tab.classList.toggle('is-active', active);
    tab.setAttribute('aria-selected', active ? 'true' : 'false');
  }
  logoColorInput.value = b.logoColor || '#2b2b2b';
  logoColorHex.textContent = b.logoColor ? b.logoColor.toUpperCase() : '原色';
  logoColorReset.hidden = !b.logoColor;
  brandEditInline.setAttribute('aria-pressed', editingBrand ? 'true' : 'false');
  syncBrandDimLimits();
  for (const btn of brandWeightChips.querySelectorAll('button')) {
    btn.classList.toggle('is-active', Number(btn.dataset.weight) === b.weight);
  }
  for (const tab of brandTabs.querySelectorAll('.tab')) {
    const active = tab.dataset.tab === b.mode;
    tab.classList.toggle('is-active', active);
    tab.setAttribute('aria-selected', active ? 'true' : 'false');
  }
  brandTextPanel.hidden = b.mode !== 'text';
  brandLogoPanel.hidden = b.mode !== 'logo';
  if (brandGroup) brandGroup.visible = shared.visible;
  if (brandFront) brandFront.visible = true;
  if (brandBack) brandBack.visible = !!shared.doubleSided;
}

// 切换当前编辑的正面 / 背面：两面配置与 LOGO 完全独立
function switchBrandSide(side) {
  if (side !== 'front' && side !== 'back') return;
  if (state.brandSide === side) return;
  if (editingBrand) exitBrandEdit(false);
  saveActiveLogoRefs();
  state.brandSide = side;
  state.brand = state.brandFaces[side];
  syncActiveLogoRefs();
  syncBrandUI();
  updateLogoPreview();
  renderBrandTexture('front');
  renderBrandTexture('back');
  applyBrandPlacement();
  updateBrandOverlay();
}

// 品牌事件绑定
brandExpand.addEventListener('click', () => {
  const expanded = brandExpand.getAttribute('aria-expanded') === 'true';
  brandExpand.setAttribute('aria-expanded', expanded ? 'false' : 'true');
  brandContent.hidden = expanded;
});
brandToggle.addEventListener('change', () => {
  state.brandShared.visible = brandToggle.checked;
  syncBrandUI();
  applyBrandPlacement();
});
let backInitialized = false;
brandDoubleToggle.addEventListener('change', () => {
  state.brandShared.doubleSided = brandDoubleToggle.checked;
  if (state.brandShared.doubleSided && !backInitialized) {
    // 首次开启双面时，背面沿用正面当前内容；之后两面完全独立编辑
    saveActiveLogoRefs();
    state.brandFaces.back = { ...state.brandFaces.front };
    faceLogos.back = { ...faceLogos.front, processedCanvas: null, processedKey: '' };
    backInitialized = true;
    renderBrandTexture('back');
  }
  syncBrandUI();
  applyBrandPlacement();
  updateBrandOverlay();
});
brandSideTabs.addEventListener('click', (event) => {
  const tab = event.target.closest('.tab[data-side]');
  if (tab) switchBrandSide(tab.dataset.side);
});
brandLinkToggle.addEventListener('change', () => {
  state.brandShared.linkMove = brandLinkToggle.checked;
  syncBrandUI();
});
brandCopyFace.addEventListener('click', () => {
  const from = state.brandSide;
  const to = OTHER_SIDE(from);
  saveActiveLogoRefs();
  const other = state.brandFaces[to];
  const src = state.brandFaces[from];
  for (const key of Object.keys(DEFAULT_BRAND_FACE)) other[key] = src[key];
  other.initialized = true;
  faceLogos[to] = {
    image: faceLogos[from].image,
    originalSrc: faceLogos[from].originalSrc,
    processedCanvas: null,
    processedKey: ''
  };
  renderBrandTexture(to);
  applyBrandPlacement();
  updateBrandOverlay();
});
brandUniformToggle.addEventListener('change', () => {
  state.brand.uniform = brandUniformToggle.checked;
  if (state.brand.uniform) state.brand.aspect = state.brand.heightCm / state.brand.lengthCm;
  syncBrandUI();
  updateBrandGeometry();
});
brandTabs.addEventListener('click', (event) => {
  const tab = event.target.closest('.tab');
  if (!tab) return;
  state.brand.mode = tab.dataset.tab;
  syncBrandUI();
  renderBrandTexture();
});
brandEnInput.addEventListener('input', () => { state.brand.en = brandEnInput.value; renderBrandTexture(); });
brandZhInput.addEventListener('input', () => { state.brand.zh = brandZhInput.value; renderBrandTexture(); });
brandEnFont.addEventListener('change', () => { state.brand.enFont = brandEnFont.value; renderBrandTexture(); });
brandZhFont.addEventListener('change', () => { state.brand.zhFont = brandZhFont.value; renderBrandTexture(); });

// ---------- 读取本机字体（Font Access API，需 localhost/HTTPS + 用户授权） ----------
const CJK_FONT_KEYWORDS = /yahei|yahei|simhei|simsun|kaiti|fangsong|pingfang|noto.*(cjk|sc|tc|jp|kr)|source han|heiti|songti|dengxian|mingliu|sthei|stkaiti|stsong|微软雅黑|黑体|宋体|楷体|仿宋|苹方|思源|FZ|方正/i;

readLocalFontsBtn.addEventListener('click', async () => {
  if (!('queryLocalFonts' in window)) {
    localFontStatus.textContent = '当前浏览器不支持读取本机字体（需 Chrome / Edge 103+，且在 localhost 或 HTTPS 下打开）；已保留系统常用字体。';
    return;
  }
  readLocalFontsBtn.disabled = true;
  localFontStatus.textContent = '正在读取本机字体…';
  try {
    const fonts = await window.queryLocalFonts();
    const families = [...new Set(Array.from(fonts, (f) => f.family))].sort((a, b) => a.localeCompare(b, 'zh-CN'));
    const cjk = families.filter((f) => CJK_FONT_KEYWORDS.test(f));
    const fill = (select, list, current) => {
      const web = [...select.options].filter((o) => o.dataset.web === '1').map((o) => ({ value: o.value, label: o.textContent }));
      select.innerHTML = '';
      for (const item of web) {
        const o = document.createElement('option');
        o.value = item.value;
        o.dataset.web = '1';
        o.textContent = item.label;
        select.appendChild(o);
      }
      for (const name of list) {
        if (web.some((w) => w.value.toLowerCase() === name.toLowerCase())) continue;
        const o = document.createElement('option');
        o.value = name;
        o.textContent = name + (name.toLowerCase() === current.toLowerCase() ? '（当前使用）' : '');
        select.appendChild(o);
      }
      select.value = current;
      if (!select.value) select.selectedIndex = 0;
    };
    fill(brandEnFont, families, state.brand.enFont);
    fill(brandZhFont, cjk.length ? cjk : families, state.brand.zhFont);
    state.brand.enFont = brandEnFont.value;
    state.brand.zhFont = brandZhFont.value;
    renderBrandTexture();
    localFontStatus.textContent = families.length
      ? `已读取本机 ${families.length} 个字体（其中中文字体 ${cjk.length} 个），当前使用：${state.brand.enFont} / ${state.brand.zhFont}`
      : '浏览器未返回本机字体列表，已保留系统常用字体；请在本地 Chrome / Edge 中打开并授权字体读取。';
  } catch (err) {
    localFontStatus.textContent = err && err.name === 'NotAllowedError'
      ? '未获得字体读取权限：请在浏览器弹窗中点击「允许」后重试。'
      : '读取本机字体失败：' + (err?.message || '浏览器限制') + '，已保留系统常用字体。';
  } finally {
    readLocalFontsBtn.disabled = false;
  }
});
brandWeightChips.addEventListener('click', (event) => {
  const btn = event.target.closest('button[data-weight]');
  if (!btn) return;
  state.brand.weight = Number(btn.dataset.weight);
  syncBrandUI();
  renderBrandTexture();
});
brandColorInput.addEventListener('input', () => {
  state.brand.color = brandColorInput.value.toLowerCase();
  syncBrandUI();
  renderBrandTexture();
});
function updateLogoPreview() {
  if (!logoImage) {
    logoPreview.hidden = true;
    return;
  }
  const img = getProcessedLogoImage();
  logoPreviewImg.src = img === logoImage ? logoOriginalSrc : img.toDataURL('image/png');
  logoPreview.hidden = false;
}

function loadLogoFile(file) {
  if (!file || !file.type.startsWith('image/')) return;
  const reader = new FileReader();
  reader.onload = () => {
    const img = new Image();
    img.onload = () => {
      logoImage = img;
      logoOriginalSrc = reader.result;
      processedLogoCanvas = null;
      processedLogoKey = '';
      saveActiveLogoRefs();
      state.brand.logoColor = null;
      updateLogoPreview();
      state.brand.mode = 'logo';
      state.brandShared.visible = true;
      syncBrandUI();
      renderBrandTexture();
    };
    img.src = reader.result;
  };
  reader.readAsDataURL(file);
}

logoFile.addEventListener('change', () => loadLogoFile(logoFile.files[0]));
logoDropzone.addEventListener('dragover', (e) => { e.preventDefault(); logoDropzone.classList.add('is-dragover'); });
logoDropzone.addEventListener('dragleave', () => logoDropzone.classList.remove('is-dragover'));
logoDropzone.addEventListener('drop', (e) => {
  e.preventDefault();
  logoDropzone.classList.remove('is-dragover');
  loadLogoFile(e.dataTransfer.files[0]);
});
logoClear.addEventListener('click', () => {
  logoImage = null;
  logoOriginalSrc = '';
  processedLogoCanvas = null;
  processedLogoKey = '';
  saveActiveLogoRefs();
  state.brand.logoColor = null;
  logoFile.value = '';
  logoPreview.hidden = true;
  state.brand.mode = 'text';
  syncBrandUI();
  renderBrandTexture();
});

logoColorInput.addEventListener('input', () => {
  state.brand.logoColor = logoColorInput.value.toLowerCase();
  processedLogoKey = '';
  saveActiveLogoRefs();
  syncBrandUI();
  updateLogoPreview();
  renderBrandTexture();
});
logoColorReset.addEventListener('click', () => {
  state.brand.logoColor = null;
  processedLogoKey = '';
  saveActiveLogoRefs();
  syncBrandUI();
  updateLogoPreview();
  renderBrandTexture();
});

// 网页字体加载完成后重绘一次，确保用上 Montserrat / Noto Sans SC
if (document.fonts && document.fonts.ready) {
  document.fonts.ready.then(() => {
    renderBrandTexture('front');
    renderBrandTexture('back');
  });
}

// ------------------------------------------------------------
// 7. 相机取景：始终对准当前显示模型的中心
// ------------------------------------------------------------
const _box = new THREE.Box3();
const _sphere = new THREE.Sphere();
const _dir = new THREE.Vector3();

function fitCameraToModel(dirOverride) {
  const root = activeGeometryRoot();
  if (!model || !root) return;

  model.updateMatrixWorld(true);
  _box.setFromObject(root);
  _box.getBoundingSphere(_sphere);
  const center = _sphere.center;
  const radius = _sphere.radius;

  const vFov = THREE.MathUtils.degToRad(FOV);
  const hFov = 2 * Math.atan(Math.tan(vFov / 2) * camera.aspect);
  const distance = (radius / Math.sin(Math.min(vFov, hFov) / 2)) * FIT_MARGIN;

  if (dirOverride) _dir.copy(dirOverride);
  else _dir.copy(camera.position).sub(controls.target);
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
// 8. 尺寸参数：整体按轴缩放 + 细部实时重建
// ------------------------------------------------------------
function axisScale(key) {
  return state[key + 'Cm'] / DIM_SPECS[key].def;
}

function applyModelState() {
  const parametric = useParametric();
  if (parametric && paramDirty) rebuildParamGeometry();
  if (glbGroup && paramGroup) {
    glbGroup.visible = !parametric;
    paramGroup.visible = parametric;
  }
  updateBrandGeometry();

  if (model) {
    let sx, sy, sz;
    if (state.uniform) {
      sx = sy = sz = axisScale('length');
      model.scale.setScalar(sx);
    } else {
      sx = axisScale('length'); sy = axisScale('height'); sz = axisScale('width');
      model.scale.set(sx, sy, sz);
    }
    model.rotation.y = THREE.MathUtils.degToRad(state.rotationDeg);
    // 接触阴影随底座尺寸与整体缩放同步变化
    contactShadow.scale.set((state.detailCm.baseLength / 120) * sx, (state.detailCm.baseWidth / 25) * sz, 1);
    fitCameraToModel();
    if (!parametric) updateLodForDistance(performance.now(), true);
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
    let s = value / DIM_SPECS[key].def;
    for (const k of OVERALL_KEYS) {
      s = Math.min(MAX_CM / DIM_SPECS[k].def, Math.max(MIN_CM / DIM_SPECS[k].def, s));
    }
    for (const k of OVERALL_KEYS) {
      state[k + 'Cm'] = round2(DIM_SPECS[k].def * s);
      syncDimRow(k, state[k + 'Cm']);
    }
  } else if (OVERALL_KEYS.includes(key)) {
    state[key + 'Cm'] = value;
  } else {
    state.detailCm[key] = value;
    paramDirty = true;
  }
  applyModelState();
}

uniformToggle.addEventListener('change', () => {
  state.uniform = uniformToggle.checked;
  if (state.uniform) setDimension('length', state.lengthCm);
  else applyModelState();
});

detailToggle.addEventListener('click', () => {
  const expanded = detailToggle.getAttribute('aria-expanded') === 'true';
  detailToggle.setAttribute('aria-expanded', expanded ? 'false' : 'true');
  detailParams.hidden = expanded;
});

// ------------------------------------------------------------
// 9. 正面复位 + 自动旋转开关
// ------------------------------------------------------------
frontViewBtn.addEventListener('click', () => {
  // 关闭自动旋转，让复位后的正面视角稳定停留
  if (state.autoRotate) {
    state.autoRotate = false;
    controls.autoRotate = false;
    autoRotateBtn.setAttribute('aria-pressed', 'false');
  }
  if (!model) return;
  // 沿模型当前水平旋转角得到正面方向：rotationDeg=0 时就是 +Z
  const frontDir = FRONT_DIR.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), model.rotation.y);
  fitCameraToModel(frontDir);
});

autoRotateBtn.addEventListener('click', () => {
  state.autoRotate = !state.autoRotate;
  controls.autoRotate = state.autoRotate;
  autoRotateBtn.setAttribute('aria-pressed', state.autoRotate ? 'true' : 'false');
});

// ------------------------------------------------------------
// 10. 颜色与材质工艺
// ------------------------------------------------------------
function allProductMaterials() {
  const extra = [];
  if (paramFrameMaterial) extra.push(paramFrameMaterial);
  if (paramBodyMaterial) extra.push(paramBodyMaterial);
  return [...new Set([...frameMaterials, ...bodyMaterials, ...extra])];
}

function applyFrameColor(hex) {
  state.frameColor = hex;
  for (const mat of frameMaterials) mat.color.set(hex);
  if (paramFrameMaterial) paramFrameMaterial.color.set(hex);
  frameColorInput.value = hex;
  frameColorHex.textContent = hex.toUpperCase();
  refreshColorSelectionUI();
}

function applyBodyColor(hex) {
  state.bodyColor = hex;
  for (const mat of bodyMaterials) mat.color.set(hex);
  if (paramBodyMaterial) paramBodyMaterial.color.set(hex);
  bodyColorInput.value = hex;
  bodyColorHex.textContent = hex.toUpperCase();
  refreshColorSelectionUI();
}

// 预设颜色 / RAL 色卡：只作用于当前选中部件
function applySelectedPartColor(hex) {
  if (state.selectedPart === 'body') applyBodyColor(hex);
  else applyFrameColor(hex);
}

// 颜色预设与色卡的高亮状态跟随「当前选中部件」的颜色
function refreshColorSelectionUI() {
  const hex = state.selectedPart === 'body' ? state.bodyColor : state.frameColor;
  setActiveColorButton(hex);
  setActiveRalSwatch(hex);
}

function setActiveColorButton(hex) {
  const target = hex.toLowerCase();
  for (const btn of colorOptions.querySelectorAll('.color-btn')) {
    const active = btn.dataset.color.toLowerCase() === target;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-pressed', active ? 'true' : 'false');
  }
}

function setActiveRalSwatch(hex) {
  for (const btn of ralGrid.querySelectorAll('.ral-swatch')) {
    const active = btn.dataset.color.toLowerCase() === hex.toLowerCase();
    btn.classList.toggle('is-active', active);
  }
}

// ---------- 部件选择与高亮（点哪里改哪里） ----------
const PART_LABELS = { frame: '边框 / 底座', body: '面板（箱体）' };

function applyPartHighlight() {
  const active = state.selectedPart;
  const mark = (mats, on) => {
    for (const mat of mats) {
      if (!mat || !mat.emissive) continue;
      if (on) {
        mat.emissive.copy(HIGHLIGHT_COLOR);
        mat.emissiveIntensity = HIGHLIGHT_INTENSITY;
      } else {
        mat.emissive.setRGB(0, 0, 0);
        mat.emissiveIntensity = 1;
      }
    }
  };
  mark(frameMaterials, active === 'frame');
  mark(bodyMaterials, active === 'body');
  if (paramFrameMaterial) mark([paramFrameMaterial], active === 'frame');
  if (paramBodyMaterial) mark([paramBodyMaterial], active === 'body');
}

function selectPart(part, { silent = false } = {}) {
  if (part !== 'frame' && part !== 'body') return;
  state.selectedPart = part;
  for (const tab of partTabs.querySelectorAll('.part-tab')) {
    const active = tab.dataset.part === part;
    tab.classList.toggle('is-active', active);
    tab.setAttribute('aria-selected', active ? 'true' : 'false');
  }
  if (partHint) {
    partHint.textContent = `当前选中：${PART_LABELS[part]}。颜色按钮与色卡只修改该部件，点击模型上的部件可切换。`;
  }
  applyPartHighlight();
  refreshColorSelectionUI();
  if (!silent) {
    // 让「产品颜色」区域轻微反馈，提示当前改的是哪个部件
    colorOptions.classList.remove('part-flash');
    void colorOptions.offsetWidth;
    colorOptions.classList.add('part-flash');
  }
}

partTabs.addEventListener('click', (event) => {
  const tab = event.target.closest('.part-tab');
  if (tab) selectPart(tab.dataset.part);
});

colorOptions.addEventListener('click', (event) => {
  const btn = event.target.closest('.color-btn');
  if (!btn) return;
  applySelectedPartColor(btn.dataset.color);
});

frameColorInput.addEventListener('input', () => applyFrameColor(frameColorInput.value.toLowerCase()));
bodyColorInput.addEventListener('input', () => applyBodyColor(bodyColorInput.value.toLowerCase()));

// ---------- 导入色卡 / RAL 色号网格 ----------
function renderRalGrid() {
  const q = ralSearch.value.trim().toLowerCase();
  const list = state.palette.filter((c) => !q || c.code.toLowerCase().includes(q) || c.hex.includes(q));
  ralGrid.innerHTML = '';
  for (const item of list) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'ral-swatch';
    btn.dataset.code = item.code;
    btn.dataset.color = item.hex;
    btn.title = `${item.code} · ${item.hex.toUpperCase()}`;
    btn.innerHTML =
      `<span class="ral-swatch__chip" style="--chip: ${item.hex}"></span>` +
      `<span class="ral-swatch__code">${item.code}</span>`;
    ralGrid.appendChild(btn);
  }
  ralCount.textContent = state.palette.length + ' 色';
  refreshColorSelectionUI();
}

ralToggle.addEventListener('click', () => {
  const expanded = ralToggle.getAttribute('aria-expanded') === 'true';
  ralToggle.setAttribute('aria-expanded', expanded ? 'false' : 'true');
  ralPanel.hidden = expanded;
});

ralSearch.addEventListener('input', renderRalGrid);
ralGrid.addEventListener('click', (event) => {
  const btn = event.target.closest('.ral-swatch');
  if (!btn) return;
  applySelectedPartColor(btn.dataset.color);
});

importPaletteBtn.addEventListener('click', () => paletteFile.click());
paletteFile.addEventListener('change', () => {
  if (paletteFile.files[0]) importPaletteImage(paletteFile.files[0]);
  paletteFile.value = '';
});

// 从任意色卡图片里提取主色块，作为追加色号（C01、C02…）导入到色卡列表
function importPaletteImage(file) {
  const reader = new FileReader();
  reader.onload = () => {
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas');
      const scale = Math.min(1, 160 / Math.max(img.width, img.height));
      c.width = Math.max(1, Math.round(img.width * scale));
      c.height = Math.max(1, Math.round(img.height * scale));
      const ctx = c.getContext('2d');
      ctx.drawImage(img, 0, 0, c.width, c.height);
      const data = ctx.getImageData(0, 0, c.width, c.height).data;
      const buckets = new Map();
      for (let i = 0; i < data.length; i += 4) {
        const r = data[i], g = data[i + 1], b = data[i + 2];
        if (r > 235 && g > 235 && b > 235) continue; // 跳过白底/白字
        const key = `${r >> 4}-${g >> 4}-${b >> 4}`;
        const e = buckets.get(key) || { r: 0, g: 0, b: 0, n: 0 };
        e.r += r; e.g += g; e.b += b; e.n++;
        buckets.set(key, e);
      }
      const picked = [...buckets.values()]
        .filter((e) => e.n >= 6)
        .sort((a, b) => b.n - a.n)
        .slice(0, 36)
        .map((e) => '#' + [e.r / e.n, e.g / e.n, e.b / e.n].map((v) => Math.round(v).toString(16).padStart(2, '0')).join(''));
      // 去重并避开已导入的色号
      const existing = new Set(state.palette.map((x) => x.hex.toLowerCase()));
      let added = 0;
      for (const hex of picked) {
        if (existing.has(hex)) continue;
        existing.add(hex);
        added++;
        state.palette.push({ code: 'C' + String(added).padStart(2, '0'), hex });
      }
      renderRalGrid();
      ralStatus.textContent = added
        ? `已从「${file.name}」导入 ${added} 个颜色（C01–C${String(added).padStart(2, '0')}）`
        : '图片中的颜色已全部在色卡中，无需重复导入';
    };
    img.src = reader.result;
  };
  reader.readAsDataURL(file);
}

// ---------- 产品工艺：金属度 / 粗糙度 / 透明度（作用于整个产品） ----------
function applyFinish() {
  const transparent = state.opacity < 0.999;
  for (const mat of allProductMaterials()) {
    mat.metalness = state.metalness;
    mat.roughness = state.roughness;
    mat.opacity = state.opacity;
    if (mat.transparent !== transparent) {
      mat.transparent = transparent; // 只在布尔变化时触发着色器更新，避免滑块卡顿
      mat.needsUpdate = true;
    }
  }
  for (const side of ['front', 'back']) {
    if (brandMaterials[side]) brandMaterials[side].opacity = state.opacity;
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

opacityInput.addEventListener('input', () => {
  state.opacity = Number(opacityInput.value) / 100;
  opacityValue.textContent = opacityInput.value + '%';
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
// 10b. PS 风格「字体及LOGO」画布直接编辑：选框 / 缩放 / 移动 / 旋转 / 撤销重做
// ------------------------------------------------------------
const SVG_NS = 'http://www.w3.org/2000/svg';
const BRAND_HANDLES = [
  { id: 'nw', sx: -1, sy:  1, cursor: 'nwse-resize' },
  { id: 'n',  sx:  0, sy:  1, cursor: 'ns-resize' },
  { id: 'ne', sx:  1, sy:  1, cursor: 'nesw-resize' },
  { id: 'e',  sx:  1, sy:  0, cursor: 'ew-resize' },
  { id: 'se', sx:  1, sy: -1, cursor: 'nwse-resize' },
  { id: 's',  sx:  0, sy: -1, cursor: 'ns-resize' },
  { id: 'sw', sx: -1, sy: -1, cursor: 'nesw-resize' },
  { id: 'w',  sx: -1, sy:  0, cursor: 'ew-resize' }
];
let brandHistory = [];
let brandHistoryIndex = -1;
let brandEntrySnapshot = null;
let brandDrag = null;

function captureSideTransform(side) {
  const b = state.brandFaces[side];
  return {
    lengthCm: b.lengthCm,
    heightCm: b.heightCm,
    offsetX: b.offsetX,
    offsetY: b.offsetY,
    rotationDeg: b.rotationDeg,
    flipX: b.flipX,
    uniform: b.uniform,
    aspect: b.aspect
  };
}

// 历史快照同时记录正反面，撤销/重做可准确还原两面状态
function captureBrandTransform() {
  return {
    sides: { front: captureSideTransform('front'), back: captureSideTransform('back') },
    activeSide: state.brandSide,
    linkMove: state.brandShared.linkMove
  };
}

function setActiveSideSilent(side) {
  if (state.brandSide === side) return;
  saveActiveLogoRefs();
  state.brandSide = side;
  state.brand = state.brandFaces[side];
  syncActiveLogoRefs();
  updateLogoPreview();
}

function applyBrandTransform(snap) {
  state.brandShared.linkMove = !!snap.linkMove;
  setActiveSideSilent(snap.activeSide);
  for (const side of ['front', 'back']) {
    Object.assign(state.brandFaces[side], snap.sides[side]);
  }
  syncBrandUI();
  updateBrandGeometry();
  renderBrandTexture('front');
  renderBrandTexture('back');
  applyBrandPlacement();
  updateBrandOverlay();
  updateBrandHistoryButtons();
}

function updateBrandHistoryButtons() {
  beUndoBtn.disabled = brandHistoryIndex <= 0;
  beRedoBtn.disabled = brandHistoryIndex >= brandHistory.length - 1;
}

function pushBrandHistory() {
  brandHistory = brandHistory.slice(0, brandHistoryIndex + 1);
  brandHistory.push(captureBrandTransform());
  if (brandHistory.length > 40) brandHistory.shift();
  brandHistoryIndex = brandHistory.length - 1;
  updateBrandHistoryButtons();
}

// 把当前编辑面 pivot 坐标（cm，相对面板中心）投影到画布像素坐标。
// 拖动移动的 offsetX / offsetY 存的是 pivot 坐标，背面平面因绕 Y 轴旋转 180°，
// 平面局部 X 与 pivot X 相反，必须用 pivot 基向量换算才不会左右/上下反向。
function pivotLocalToScreen(uCm, vCm) {
  const pivot = activeBrandPivot();
  if (!pivot) return { x: 0, y: 0 };
  pivot.updateWorldMatrix(true, false);
  const v = new THREE.Vector3(uCm / 100, vCm / 100, 0).applyMatrix4(pivot.matrixWorld).project(camera);
  const rect = viewer.getBoundingClientRect();
  return { x: (v.x * 0.5 + 0.5) * rect.width, y: (-v.y * 0.5 + 0.5) * rect.height };
}

// 把当前编辑面的品牌局部坐标（cm，相对中心）投影到画布像素坐标
function brandLocalToScreen(uCm, vCm) {
  const plane = activeBrandPlane();
  if (!plane) return { x: 0, y: 0 };
  plane.updateWorldMatrix(true, false);
  const v = new THREE.Vector3(uCm / 100, vCm / 100, 0).applyMatrix4(plane.matrixWorld).project(camera);
  const rect = viewer.getBoundingClientRect();
  return { x: (v.x * 0.5 + 0.5) * rect.width, y: (-v.y * 0.5 + 0.5) * rect.height };
}

// 面板可印区域的中心（offset=0）在画布上的投影，用于居中磁吸引导线
function panelCenterToScreen() {
  if (!brandGroup) return { x: 0, y: 0 };
  brandGroup.updateWorldMatrix(true, false);
  const v = new THREE.Vector3(0, brandPlaneSize().y, 0).applyMatrix4(brandGroup.matrixWorld).project(camera);
  const rect = viewer.getBoundingClientRect();
  return { x: (v.x * 0.5 + 0.5) * rect.width, y: (-v.y * 0.5 + 0.5) * rect.height };
}

const svgGuideV = document.createElementNS(SVG_NS, 'line');
svgGuideV.setAttribute('class', 'be-guide');
svgGuideV.setAttribute('hidden', '1');
const svgGuideH = document.createElementNS(SVG_NS, 'line');
svgGuideH.setAttribute('class', 'be-guide');
svgGuideH.setAttribute('hidden', '1');
const svgHit = document.createElementNS(SVG_NS, 'polygon');
svgHit.setAttribute('class', 'be-hit');
const svgOutline = document.createElementNS(SVG_NS, 'polygon');
svgOutline.setAttribute('class', 'be-outline');
const svgRotateStem = document.createElementNS(SVG_NS, 'line');
svgRotateStem.setAttribute('class', 'be-rotate-stem');
const svgRotate = document.createElementNS(SVG_NS, 'circle');
svgRotate.setAttribute('class', 'be-rotate');
svgRotate.setAttribute('r', '6');
svgRotate.setAttribute('data-rotate', '1');
const svgHandles = {};
for (const h of BRAND_HANDLES) {
  const r = document.createElementNS(SVG_NS, 'rect');
  r.setAttribute('class', 'be-handle');
  r.setAttribute('width', '8');
  r.setAttribute('height', '8');
  r.setAttribute('data-handle', h.id);
  r.style.cursor = h.cursor;
  svgHandles[h.id] = r;
}
brandEditorSvg.append(svgGuideV, svgGuideH, svgHit, svgOutline, svgRotateStem, svgRotate);
for (const h of BRAND_HANDLES) brandEditorSvg.appendChild(svgHandles[h.id]);

function updateBrandOverlay() {
  if (!editingBrand || !activeBrandPivot() || !brandGroup || !brandGroup.visible) return;
  const L = state.brand.lengthCm;
  const H = state.brand.heightCm;
  const tl = brandLocalToScreen(-L / 2,  H / 2);
  const tr = brandLocalToScreen( L / 2,  H / 2);
  const br = brandLocalToScreen( L / 2, -H / 2);
  const bl = brandLocalToScreen(-L / 2, -H / 2);
  const pts = `${tl.x},${tl.y} ${tr.x},${tr.y} ${br.x},${br.y} ${bl.x},${bl.y}`;
  svgHit.setAttribute('points', pts);
  svgOutline.setAttribute('points', pts);

  for (const h of BRAND_HANDLES) {
    const p = brandLocalToScreen(h.sx * L / 2, h.sy * H / 2);
    svgHandles[h.id].setAttribute('x', p.x - 4);
    svgHandles[h.id].setAttribute('y', p.y - 4);
  }

  // 旋转手柄固定在选框的正上方（类似 PS），避免旋转 180° 后跑到下方与工具栏重叠
  const xs = [tl.x, tr.x, br.x, bl.x];
  const ys = [tl.y, tr.y, br.y, bl.y];
  const topMid = { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: Math.min(...ys) };
  const rot = { x: topMid.x, y: topMid.y - 26 };
  svgRotateStem.setAttribute('x1', topMid.x);
  svgRotateStem.setAttribute('y1', topMid.y);
  svgRotateStem.setAttribute('x2', rot.x);
  svgRotateStem.setAttribute('y2', rot.y);
  svgRotate.setAttribute('cx', rot.x);
  svgRotate.setAttribute('cy', rot.y);

  const boxBottom = Math.max(tl.y, tr.y, br.y, bl.y);
  const tbTop = Math.min(viewer.clientHeight - 62, Math.max(8, boxBottom + 14));
  brandEditorToolbar.style.top = tbTop + 'px';
  brandEditorToolbar.style.bottom = 'auto';

  if (centerSnapState.active) {
    const c = panelCenterToScreen();
    svgGuideV.setAttribute('x1', c.x); svgGuideV.setAttribute('x2', c.x);
    svgGuideV.setAttribute('y1', 0); svgGuideV.setAttribute('y2', viewer.clientHeight);
    svgGuideH.setAttribute('x1', 0); svgGuideH.setAttribute('x2', viewer.clientWidth);
    svgGuideH.setAttribute('y1', c.y); svgGuideH.setAttribute('y2', c.y);
  }
}

const centerSnapState = { active: false, x: false, y: false };
function setCenterSnapFeedback(snapX, snapY, isExplicit = false) {
  centerSnapState.active = snapX || snapY || isExplicit;
  centerSnapState.x = snapX;
  centerSnapState.y = snapY;
  const showV = snapX || isExplicit;
  const showH = snapY || isExplicit;
  svgGuideV.removeAttribute('hidden');
  svgGuideH.removeAttribute('hidden');
  svgGuideV.style.display = showV ? '' : 'none';
  svgGuideH.style.display = showH ? '' : 'none';
  if (brandEditorTip) {
    const label = isExplicit || (snapX && snapY)
      ? '已磁吸居中'
      : snapX ? '已磁吸水平居中' : snapY ? '已磁吸垂直居中' : brandTipDefaultText;
    brandEditorTip.textContent = label;
  }
  if (centerSnapState.active) {
    const c = panelCenterToScreen();
    svgGuideV.setAttribute('x1', c.x); svgGuideV.setAttribute('x2', c.x);
    svgGuideV.setAttribute('y1', 0); svgGuideV.setAttribute('y2', viewer.clientHeight);
    svgGuideH.setAttribute('x1', 0); svgGuideH.setAttribute('x2', viewer.clientWidth);
    svgGuideH.setAttribute('y1', c.y); svgGuideH.setAttribute('y2', c.y);
  }
}

function enterBrandEdit() {
  if (!model || !activeBrandPivot()) return;
  if (!state.brandShared.visible) {
    state.brandShared.visible = true;
    syncBrandUI();
    applyBrandPlacement();
  }
  editingBrand = true;
  brandEntrySnapshot = captureBrandTransform();
  brandHistory = [brandEntrySnapshot];
  brandHistoryIndex = 0;
  updateBrandHistoryButtons();
  brandEditor.hidden = false;
  brandEditBtn.setAttribute('aria-pressed', 'true');
  brandEditInline.setAttribute('aria-pressed', 'true');
  controls.enabled = false; // 拖动选框时不要旋转相机
  if (state.autoRotate) {
    state.autoRotate = false;
    controls.autoRotate = false;
    autoRotateBtn.setAttribute('aria-pressed', 'false');
  }
  updateBrandOverlay();
}

function exitBrandEdit(revert = false) {
  if (!editingBrand) return;
  editingBrand = false;
  brandDrag = null;
  setRotateSnapFeedback(false);
  setCenterSnapFeedback(false, false);
  brandEditor.hidden = true;
  brandEditBtn.setAttribute('aria-pressed', 'false');
  brandEditInline.setAttribute('aria-pressed', 'false');
  controls.enabled = true;
  if (revert && brandEntrySnapshot) applyBrandTransform(brandEntrySnapshot);
  brandHistory = [];
  brandHistoryIndex = -1;
  updateBrandHistoryButtons();
}

brandEditBtn.addEventListener('click', () => (editingBrand ? exitBrandEdit() : enterBrandEdit()));
brandEditInline.addEventListener('click', () => (editingBrand ? exitBrandEdit() : enterBrandEdit()));
beUndoBtn.addEventListener('click', () => {
  if (brandHistoryIndex <= 0) return;
  brandHistoryIndex--;
  applyBrandTransform(brandHistory[brandHistoryIndex]);
});
beRedoBtn.addEventListener('click', () => {
  if (brandHistoryIndex >= brandHistory.length - 1) return;
  brandHistoryIndex++;
  applyBrandTransform(brandHistory[brandHistoryIndex]);
});
function resetSideTransform(side) {
  const b = state.brandFaces[side];
  b.lengthCm = DEFAULT_BRAND_FACE.lengthCm;
  b.heightCm = DEFAULT_BRAND_FACE.heightCm;
  b.aspect = DEFAULT_BRAND_FACE.aspect;
  b.offsetX = 0;
  b.offsetY = 0;
  b.rotationDeg = 0;
  b.flipX = false;
  b.uniform = false;
}

function centerBrandActive() {
  const sides = state.brandShared.linkMove ? ['front', 'back'] : [state.brandSide];
  for (const side of sides) {
    state.brandFaces[side].offsetX = 0;
    state.brandFaces[side].offsetY = 0;
  }
  setCenterSnapFeedback(true, true, true);
  applyBrandPlacement();
  updateBrandOverlay();
  pushBrandHistory();
}

beResetBtn.addEventListener('click', () => {
  const sides = state.brandShared.linkMove ? ['front', 'back'] : [state.brandSide];
  for (const side of sides) resetSideTransform(side);
  setCenterSnapFeedback(false, false);
  setRotateSnapFeedback(false);
  syncBrandUI();
  updateBrandGeometry();
  renderBrandTexture('front');
  renderBrandTexture('back');
  applyBrandPlacement();
  updateBrandOverlay();
  pushBrandHistory();
});
beFlipBtn.addEventListener('click', () => {
  const sides = state.brandShared.linkMove ? ['front', 'back'] : [state.brandSide];
  for (const side of sides) state.brandFaces[side].flipX = !state.brandFaces[side].flipX;
  applyBrandPlacement();
  updateBrandOverlay();
  pushBrandHistory();
});
beCenterBtn.addEventListener('click', centerBrandActive);
beCancelBtn.addEventListener('click', () => exitBrandEdit(true));
beDoneBtn.addEventListener('click', () => exitBrandEdit(false));

// 在画布上直接点击品牌贴片也可进入编辑
const brandRaycaster = new THREE.Raycaster();
let canvasDownPos = null;
let brandBlankExitAt = 0;
renderer.domElement.addEventListener('pointerdown', (e) => {
  canvasDownPos = { x: e.clientX, y: e.clientY };
});

// 编辑状态下点击选框外的空白区域：取消选中（保留当前修改并退出编辑）
viewer.addEventListener('pointerdown', (e) => {
  if (!editingBrand) return;
  const t = e.target;
  if (!t || !(t instanceof Element)) return;
  // 点工具栏、悬浮按钮、选框/手柄/旋转点时不退出
  if (t.closest('#brand-editor-toolbar, .viewer-tools, .be-hit, .be-handle, .be-rotate, .be-guide')) return;
  // 仅处理画布空白处（renderer canvas 或其容器）
  if (t !== renderer.domElement && t !== viewer) return;
  brandBlankExitAt = performance.now();
  canvasDownPos = null;
  exitBrandEdit(false);
});

// 从射线命中结果解析部件：按命中面的材质名判断（box_frame → 边框，box_body → 面板）
function getHitMaterial(hit) {
  const mats = Array.isArray(hit.object.material) ? hit.object.material : [hit.object.material];
  const idx = hit.face && Number.isInteger(hit.face.materialIndex) ? hit.face.materialIndex : 0;
  return mats[idx] || mats[0] || null;
}

// 部件拾取：返回 'frame' | 'body' | null
function pickPartAt(ndc) {
  const root = activeGeometryRoot();
  if (!root) return null;
  const meshes = [];
  root.traverse((obj) => {
    if (obj.isMesh && obj.visible && obj.geometry) meshes.push(obj);
  });
  if (meshes.length === 0) return null;
  brandRaycaster.setFromCamera(ndc, camera);
  const hits = brandRaycaster.intersectObjects(meshes, false);
  if (hits.length === 0) return null;
  // 取最近的表面作为命中；边框与面板在边缘重叠时，边框在更外侧，距离相差很小则优先边框，避免点边框边缘误选成面板
  const first = hits[0];
  const firstMat = getHitMaterial(first);
  const firstPart = firstMat?.name === BODY_MATERIAL_NAME ? 'body' : firstMat?.name === FRAME_MATERIAL_NAME ? 'frame' : null;
  if (firstPart === 'frame') return 'frame';
  const nearFrame = hits.find((h) => {
    if (h.distance - first.distance > 0.02) return false;
    return getHitMaterial(h)?.name === FRAME_MATERIAL_NAME;
  });
  if (firstPart === 'body') return nearFrame ? 'frame' : 'body';
  return nearFrame ? 'frame' : null;
}

renderer.domElement.addEventListener('click', (e) => {
  if (editingBrand || !canvasDownPos) return;
  if (performance.now() - brandBlankExitAt < 400) return;
  if (Math.hypot(e.clientX - canvasDownPos.x, e.clientY - canvasDownPos.y) > 5) return;
  const rect = renderer.domElement.getBoundingClientRect();
  const ndc = new THREE.Vector2(
    ((e.clientX - rect.left) / rect.width) * 2 - 1,
    -((e.clientY - rect.top) / rect.height) * 2 + 1
  );

  // 1) 优先处理品牌贴片：点击进入对应面的画布编辑
  if (brandGroup && brandGroup.visible) {
    brandRaycaster.setFromCamera(ndc, camera);
    const targets = [];
    if (brandFront && brandFront.visible) targets.push(brandFront);
    if (state.brandShared.doubleSided && brandBack && brandBack.visible) targets.push(brandBack);
    const hits = brandRaycaster.intersectObjects(targets, false);
    if (hits.length) {
      switchBrandSide(hits[0].object === brandBack ? 'back' : 'front');
      enterBrandEdit();
      return;
    }
  }

  // 2) 射线拾取模型部件：点哪个部件就选中哪个部件（随后颜色按钮只改它）
  const part = pickPartAt(ndc);
  if (part) selectPart(part);
});

// 选框交互：拖动内部移动 / 8 个控制点缩放 / 顶部圆点旋转
brandEditorSvg.addEventListener('pointerdown', (ev) => {
  if (!editingBrand) return;
  const handleId = ev.target.getAttribute('data-handle');
  const isRotate = ev.target === svgRotate;
  const isMove = ev.target === svgHit;
  if (!handleId && !isRotate && !isMove) return;
  ev.preventDefault();
  ev.stopPropagation();
  const rect = viewer.getBoundingClientRect();
  const px = ev.clientX - rect.left;
  const py = ev.clientY - rect.top;
  const C = brandLocalToScreen(0, 0);
  const Px = brandLocalToScreen(1, 0);
  const Py = brandLocalToScreen(0, 1);
  const ax = { x: Px.x - C.x, y: Px.y - C.y };
  const ay = { x: Py.x - C.x, y: Py.y - C.y };
  const det = ax.x * ay.y - ax.y * ay.x;
  // 移动使用 pivot 坐标基向量：背面平面局部 X 与 pivot X 相反，不能混用
  const P0 = pivotLocalToScreen(0, 0);
  const Ppx = pivotLocalToScreen(1, 0);
  const Ppy = pivotLocalToScreen(0, 1);
  const pax = { x: Ppx.x - P0.x, y: Ppx.y - P0.y };
  const pay = { x: Ppy.x - P0.x, y: Ppy.y - P0.y };
  const pdet = pax.x * pay.y - pax.y * pay.x;
  brandDrag = {
    type: handleId ? 'scale' : isRotate ? 'rotate' : 'move',
    handle: handleId ? BRAND_HANDLES.find((h) => h.id === handleId) : null,
    start: captureBrandTransform(),
    startSide: state.brandSide,
    linked: state.brandShared.linkMove,
    startPointer: { x: px, y: py },
    startAngle: Math.atan2(py - C.y, px - C.x),
    ax, ay, det, pax, pay, pdet
  };
  brandEditorSvg.setPointerCapture(ev.pointerId);
});

brandEditorSvg.addEventListener('pointermove', (ev) => {
  if (!brandDrag) return;
  ev.preventDefault();
  const rect = viewer.getBoundingClientRect();
  const px = ev.clientX - rect.left;
  const py = ev.clientY - rect.top;
  const dx = px - brandDrag.startPointer.x;
  const dy = py - brandDrag.startPointer.y;
  const side = brandDrag.startSide;
  const other = OTHER_SIDE(side);
  const s = brandDrag.start.sides[side];
  const so = brandDrag.start.sides[other];

  if (brandDrag.type === 'rotate') {
    const C = brandLocalToScreen(0, 0);
    const a = Math.atan2(py - C.y, px - C.x);
    const delta = Math.atan2(Math.sin(a - brandDrag.startAngle), Math.cos(a - brandDrag.startAngle));
    // det 反映相机在模型正面/背面与水平翻转共同作用下的投影手性；
    // 水平翻转只镜像图案、不改变旋转方向，因此再乘回翻转符号，
    // 保证正面/背面/翻转四种组合下选框都严格跟随鼠标方向转动。
    const rotSign = (brandDrag.det < 0 ? -1 : 1) * (s.flipX ? -1 : 1);
    const raw = s.rotationDeg + rotSign * delta * 180 / Math.PI;
    const snap = snapRotationAngle(raw);
    state.brandFaces[side].rotationDeg = snap.value;
    if (brandDrag.linked) state.brandFaces[other].rotationDeg = round2(so.rotationDeg + (snap.value - s.rotationDeg));
    setRotateSnapFeedback(snap.snapped, snap.normalized);
    applyBrandPlacement();
    updateBrandOverlay();
    return;
  }

  const { ax, ay, det } = brandDrag;
  if (Math.abs(det) < 1e-6) return;
  const du = (dx * ay.y - dy * ay.x) / det; // 沿平面局部 X 轴的位移（cm，用于缩放）
  const dv = (ax.x * dy - ax.y * dx) / det; // 沿平面局部 Y 轴的位移（cm，用于缩放）

  if (brandDrag.type === 'move') {
    // 移动按 pivot 基向量换算，正反面拖动方向都与鼠标一致（不会在背面反向）
    const { pax, pay, pdet } = brandDrag;
    if (Math.abs(pdet) < 1e-6) return;
    const mdu = (dx * pay.y - dy * pay.x) / pdet;
    const mdv = (pax.x * dy - pax.y * dx) / pdet;
    let nx = s.offsetX + mdu;
    let ny = s.offsetY + mdv;
    // 仅当「朝中心移动」且进入阈值时吸合，避免从中心向外微调时被粘住
    const snapX = Math.abs(nx) <= CENTER_SNAP_CM && Math.abs(nx) < Math.abs(s.offsetX);
    const snapY = Math.abs(ny) <= CENTER_SNAP_CM && Math.abs(ny) < Math.abs(s.offsetY);
    if (snapX) nx = 0;
    if (snapY) ny = 0;
    nx = round2(nx);
    ny = round2(ny);
    state.brandFaces[side].offsetX = nx;
    state.brandFaces[side].offsetY = ny;
    if (brandDrag.linked) {
      state.brandFaces[other].offsetX = round2(so.offsetX + (nx - s.offsetX));
      state.brandFaces[other].offsetY = round2(so.offsetY + (ny - s.offsetY));
    }
    setCenterSnapFeedback(snapX, snapY);
    applyBrandPlacement();
    updateBrandOverlay();
  } else if (brandDrag.type === 'scale') {
    const h = brandDrag.handle;
    // 每次从起始快照重新计算，避免累加误差；等比例开启时自动同步另一轴
    Object.assign(state.brandFaces[side], s);
    const newL = h.sx !== 0 ? Math.max(MIN_CM, s.lengthCm + h.sx * 2 * du) : s.lengthCm;
    const newH = h.sy !== 0 ? Math.max(MIN_CM, s.heightCm + h.sy * 2 * dv) : s.heightCm;
    setBrandDimensionPair(newL, newH);
    if (brandDrag.linked) {
      const cur = state.brandFaces[side];
      Object.assign(state.brandFaces[other], {
        lengthCm: cur.lengthCm, heightCm: cur.heightCm,
        uniform: cur.uniform, aspect: cur.aspect
      });
      syncBrandDimLimits();
    }
    updateBrandOverlay();
  }
});

// 旋转磁吸：接近 0° / 90° / 180° / 270° / 360° 时自动正位
function snapRotationAngle(raw) {
  const target = Math.round(raw / ROTATE_SNAP_STEP) * ROTATE_SNAP_STEP;
  const snapped = Math.abs(raw - target) <= ROTATE_SNAP_THRESHOLD;
  const value = snapped ? target : raw;
  const normalized = ((Math.round(value) % 360) + 360) % 360;
  return { value: round2(value), snapped, normalized };
}

function setRotateSnapFeedback(isSnapped, normalized = 0) {
  svgRotate.classList.toggle('is-snapped', isSnapped);
  svgRotateStem.classList.toggle('is-snapped', isSnapped);
  if (brandEditorTip) {
    brandEditorTip.textContent = isSnapped
      ? `已磁吸对齐 ${normalized}° · 松手确认`
      : brandTipDefaultText;
  }
}

function endBrandDrag(ev) {
  if (!brandDrag) return;
  brandDrag = null;
  setRotateSnapFeedback(false);
  setCenterSnapFeedback(false, false);
  if (ev && brandEditorSvg.hasPointerCapture(ev.pointerId)) brandEditorSvg.releasePointerCapture(ev.pointerId);
  pushBrandHistory();
}
brandEditorSvg.addEventListener('pointerup', endBrandDrag);
brandEditorSvg.addEventListener('pointercancel', endBrandDrag);

// ------------------------------------------------------------
// 11. 重置：恢复全部默认参数、颜色、品牌、自动旋转与默认视角
// ------------------------------------------------------------
function resetAll() {
  if (editingBrand) exitBrandEdit();
  state.uniform = false;
  uniformToggle.checked = false;
  for (const key of [...OVERALL_KEYS, ...DETAIL_KEYS]) {
    const val = DIM_SPECS[key].def;
    if (OVERALL_KEYS.includes(key)) state[key + 'Cm'] = val;
    else state.detailCm[key] = val;
    syncDimRow(key, val);
  }
  paramDirty = true;

  state.autoRotate = false;
  controls.autoRotate = false;
  autoRotateBtn.setAttribute('aria-pressed', 'false');

  state.frameColor = DEFAULT_FRAME_COLOR;
  state.bodyColor = DEFAULT_BODY_COLOR;
  selectPart('frame', { silent: true });
  applyFrameColor(DEFAULT_FRAME_COLOR);
  applyBodyColor(DEFAULT_BODY_COLOR);

  state.metalness = DEFAULT_METALNESS;
  state.roughness = DEFAULT_ROUGHNESS;
  state.opacity = DEFAULT_OPACITY;
  metalnessInput.value = String(Math.round(DEFAULT_METALNESS * 100));
  metalnessValue.textContent = Math.round(DEFAULT_METALNESS * 100) + '%';
  roughnessInput.value = String(Math.round(DEFAULT_ROUGHNESS * 100));
  roughnessValue.textContent = Math.round(DEFAULT_ROUGHNESS * 100) + '%';
  opacityInput.value = String(Math.round(DEFAULT_OPACITY * 100));
  opacityValue.textContent = Math.round(DEFAULT_OPACITY * 100) + '%';
  applyFinish();

  state.rotationDeg = DEFAULT_ROTATION_DEG;
  rotationInput.value = String(DEFAULT_ROTATION_DEG);
  rotationValue.textContent = DEFAULT_ROTATION_DEG + '°';

  logoImage = null;
  logoOriginalSrc = '';
  processedLogoCanvas = null;
  processedLogoKey = '';
  saveActiveLogoRefs();
  logoFile.value = '';
  logoPreview.hidden = true;
  faceLogos.front = { image: null, originalSrc: '', processedCanvas: null, processedKey: '' };
  faceLogos.back = { image: null, originalSrc: '', processedCanvas: null, processedKey: '' };
  state.brandFaces.front = { ...DEFAULT_BRAND_FACE };
  state.brandFaces.back = { ...DEFAULT_BRAND_FACE };
  state.brandSide = 'front';
  state.brandShared = { visible: false, doubleSided: true, linkMove: false };
  state.brand = state.brandFaces.front;
  backInitialized = false;
  syncActiveLogoRefs();
  syncBrandUI();
  updateLogoPreview();
  renderBrandTexture('front');
  renderBrandTexture('back');
  applyBrandPlacement();

  state.palette = RAL_COLORS.map((c) => ({ ...c }));
  ralSearch.value = '';
  ralStatus.textContent = '已按色卡图导入 RAL 色号，点击色块应用到当前选中部件';
  renderRalGrid();

  camera.position.copy(controls.target).addScaledVector(VIEW_DIR, 10);
  applyModelState();
}

resetBtn.addEventListener('click', resetAll);

// ------------------------------------------------------------
// 12. 加载 GLB（Draco）+ 三档 LOD（高 / 中 / 低模按相机距离自动切换）
// ------------------------------------------------------------
const dracoLoader = new DRACOLoader();
dracoLoader.setDecoderPath('./draco/');
dracoLoader.setDecoderConfig({ type: 'wasm' });

const loader = new GLTFLoader();
loader.setDRACOLoader(dracoLoader);

function loadGLTF(url) {
  return new Promise((resolve, reject) => {
    loader.load(url, resolve, undefined, reject);
  });
}

// 释放一个场景的几何体、材质与贴图（LOD 切换 / 旧模型下线时调用，避免内存泄漏）
function disposeSceneResources(root) {
  if (!root) return 0;
  let count = 0;
  root.traverse((obj) => {
    if (!obj.isMesh) return;
    if (obj.geometry) {
      obj.geometry.dispose();
      count++;
    }
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const m of mats) {
      if (!m) continue;
      for (const key of Object.keys(m)) {
        const v = m[key];
        if (v && v.isTexture) v.dispose();
      }
      m.dispose();
      count++;
    }
  });
  return count;
}

function sceneMaterials(root) {
  const mats = [];
  if (!root) return mats;
  root.traverse((o) => {
    if (!o.isMesh) return;
    const list = Array.isArray(o.material) ? o.material : [o.material];
    for (const m of list) if (m) mats.push(m);
  });
  return mats;
}

// 每档 LOD 使用自己独立的一份材质：应用当前颜色与工艺，同时保证释放旧档位时不影响新档位
function prepareLodScene(root) {
  const transparent = state.opacity < 0.999;
  root.traverse((obj) => {
    if (!obj.isMesh) return;
    obj.castShadow = true;
    obj.receiveShadow = true;
    if (Array.isArray(obj.material)) obj.material = obj.material.map((m) => (m ? m.clone() : m));
    else if (obj.material) obj.material = obj.material.clone();
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const mat of mats) {
      if (!mat) continue;
      if (mat.name === FRAME_MATERIAL_NAME) mat.color.set(state.frameColor);
      else if (mat.name === BODY_MATERIAL_NAME) mat.color.set(state.bodyColor);
      mat.metalness = state.metalness;
      mat.roughness = state.roughness;
      mat.opacity = state.opacity;
      mat.transparent = transparent;
      mat.depthWrite = !transparent;
    }
  });
}

// 重新收集当前激活 LOD 场景里的边框 / 面板材质，供颜色、工艺、高亮使用
function applyMaterialsLookup() {
  const frame = [];
  const body = [];
  if (lodState.scene) {
    lodState.scene.traverse((obj) => {
      if (!obj.isMesh) return;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const mat of mats) {
        if (!mat) continue;
        if (mat.name === FRAME_MATERIAL_NAME) frame.push(mat);
        else if (mat.name === BODY_MATERIAL_NAME) body.push(mat);
      }
    });
  }
  frameMaterials = frame;
  bodyMaterials = body;
}

function finalizeSceneOpacity(sceneObj) {
  const transparent = state.opacity < 0.999;
  for (const m of sceneMaterials(sceneObj)) {
    m.opacity = state.opacity;
    m.depthWrite = !transparent;
    if (m.transparent !== transparent) {
      m.transparent = transparent;
      m.needsUpdate = true;
    }
  }
}

// 立即结束进行中的 LOD 淡入淡出并释放淡出的旧场景
function finishLodFade() {
  const f = lodState.fade;
  if (!f || !glbGroup) return;
  lodState.fade = null;
  finalizeSceneOpacity(f.inScene);
  glbGroup.remove(f.outScene);
  lodState.disposedResources += disposeSceneResources(f.outScene);
  lodState.disposedScenes++;
}

// 渲染循环里推进淡入淡出：新模型 0→1，旧模型 1→0，结束后立刻释放旧模型
function updateLodFade(now) {
  const f = lodState.fade;
  if (!f) return;
  const t = Math.min(1, (now - f.start) / f.duration);
  const e = t * t * (3 - 2 * t);
  for (const m of f.inMats) m.opacity = state.opacity * e;
  for (const m of f.outMats) m.opacity = state.opacity * (1 - e);
  if (t >= 1) finishLodFade();
}

function updateLodBadge() {
  if (!lodBadge) return;
  const loading = !!lodState.loading;
  const level = lodState.loading || lodState.active || 'high';
  const def = LOD_LEVELS[level] || LOD_LEVELS.high;
  lodBadge.dataset.level = level;
  lodBadge.classList.toggle('is-loading', loading);
  lodBadge.textContent = loading
    ? `精度：加载${def.label}…`
    : `精度：${def.label} · ${def.tris.toLocaleString('en-US')} 面`;
}

// 加载并挂载指定精度档位；旧档位在过渡结束后释放几何体与材质
async function setLodLevel(level, { immediate = false } = {}) {
  const def = LOD_LEVELS[level];
  if (!def || !glbGroup) return;
  const token = ++lodState.token;
  lodState.loading = level;
  updateLodBadge();

  let gltf = null;
  try {
    gltf = await loadGLTF(def.url);
  } catch (err) {
    if (token !== lodState.token) return;
    if (level === 'high' && !lodState.scene) {
      // 高模加载失败时退回旧版 models/护栏.glb，保证页面仍可用
      console.warn('[护栏] high.glb 加载失败，回退 models/护栏.glb', err);
      try {
        gltf = await loadGLTF(MODEL_URL);
      } catch (err2) {
        console.error('[护栏] GLB 加载失败:', err2);
        lodState.loading = null;
        updateLodBadge();
        showBootError(
          '<p><strong>模型加载失败</strong></p>' +
          '<p>没有找到 <code>models/high.glb</code>（或 <code>models/护栏.glb</code>），请确认文件存在，并通过 <code>npm run dev</code> 打开页面。</p>'
        );
        return;
      }
    } else {
      console.warn('[护栏] LOD 加载失败:', level, err);
      if (token === lodState.token) {
        lodState.loading = null;
        updateLodBadge();
      }
      return;
    }
  }

  if (token !== lodState.token) {
    // 加载期间又切到别的档位：直接释放刚加载的场景，避免浪费资源和旧数据覆盖
    lodState.disposedResources += disposeSceneResources(gltf.scene);
    return;
  }

  const sceneObj = gltf.scene;
  prepareLodScene(sceneObj);

  // 先结束上一次未完成的过渡，释放它还在淡出的旧场景
  finishLodFade();

  if (!baseModelRadius) {
    const sphere = new THREE.Box3().setFromObject(sceneObj).getBoundingSphere(new THREE.Sphere());
    baseModelRadius = sphere.radius || 0.7;
  }

  const prevScene = lodState.scene;
  lodState.scene = sceneObj;
  lodState.active = level;
  lodState.loading = null;
  lodState.loadedScenes++;
  lodState.currentTris = def.tris;
  glbGroup.add(sceneObj);
  applyMaterialsLookup();
  applyPartHighlight();
  updateLodBadge();

  const newMats = sceneMaterials(sceneObj);
  if (immediate || !prevScene) {
    finalizeSceneOpacity(sceneObj);
    if (prevScene) {
      glbGroup.remove(prevScene);
      lodState.disposedResources += disposeSceneResources(prevScene);
      lodState.disposedScenes++;
    }
  } else {
    // 交叉淡化：过渡期间两档同时在场，结束后立即释放旧档位
    for (const m of newMats) {
      m.transparent = true;
      m.opacity = 0;
      m.depthWrite = false;
      m.needsUpdate = true;
    }
    const oldMats = sceneMaterials(prevScene);
    for (const m of oldMats) {
      m.transparent = true;
      m.depthWrite = false;
      m.needsUpdate = true;
    }
    lodState.fade = {
      inScene: sceneObj,
      outScene: prevScene,
      inMats: newMats,
      outMats: oldMats,
      start: performance.now(),
      duration: LOD_FADE_MS
    };
  }
}

// 归一化相机距离：相机到模型中心距离 / 当前模型包围球半径
function currentDistanceNorm() {
  const s = model ? model.scale : null;
  const avgScale = s ? (Math.abs(s.x) + Math.abs(s.y) + Math.abs(s.z)) / 3 : 1;
  const radius = Math.max(1e-4, (baseModelRadius || 0.7) * Math.max(1e-4, avgScale));
  return camera.position.distanceTo(controls.target) / radius;
}

// 带迟滞的档位判定，避免在阈值附近来回抖动
function pickLodLevel(norm, current = 'high') {
  const hi = LOD_HIGH_MAX;
  const far = LOD_FAR_MIN;
  const h = LOD_HYSTERESIS;
  if (current === 'high') {
    if (norm > far + h) return 'low';
    if (norm > hi + h) return 'mid';
    return 'high';
  }
  if (current === 'mid') {
    if (norm < hi - h) return 'high';
    if (norm > far + h) return 'low';
    return 'mid';
  }
  if (norm < hi - h) return 'high';
  if (norm < far - h) return 'mid';
  return 'low';
}

let lastLodCheck = 0;
function updateLodForDistance(now = performance.now(), force = false) {
  if (!model || !glbGroup || !lodState.scene) return;
  if (!force && now - lastLodCheck < 160) return;
  lastLodCheck = now;
  if (useParametric()) return; // 参数化重建模式优先，暂不切换 LOD
  const norm = currentDistanceNorm();
  lodState.norm = norm;
  const current = lodState.desired || lodState.active || 'high';
  const target = pickLodLevel(norm, current);
  lodState.desired = target;
  if (target !== lodState.active && target !== lodState.loading) setLodLevel(target);
}

function updateLodIndicator() {
  lodState.norm = currentDistanceNorm();
  updateLodBadge();
}

// 初始化：先挂高模，再应用颜色 / 工艺 / 选中高亮 / 相机取景
(async function initGuardrailScene() {
  model = new THREE.Group();
  glbGroup = new THREE.Group();
  glbGroup.name = 'GuardrailLOD';
  paramGroup = new THREE.Group();
  paramGroup.name = 'ParametricGuardrail';
  model.add(glbGroup, paramGroup);
  setupBrandGroup();
  scene.add(model);

  await setLodLevel('high', { immediate: true });
  if (!lodState.scene) return;
  if (frameMaterials.length === 0) console.warn('[护栏] 未找到材质 ' + FRAME_MATERIAL_NAME);
  if (bodyMaterials.length === 0) console.warn('[护栏] 未找到材质 ' + BODY_MATERIAL_NAME);

  applyFrameColor(state.frameColor);
  applyBodyColor(state.bodyColor);
  applyFinish();
  selectPart(state.selectedPart, { silent: true });
  syncBrandUI();
  renderRalGrid();
  applyModelState();
  updateLodIndicator();
})();

function showBootError(html) {
  if (!bootTip) return;
  bootTip.style.display = 'flex';
  bootTip.innerHTML = html;
}

// ------------------------------------------------------------
// 13. 渲染循环：首帧成功后撤掉「加载中，请稍候」
// ------------------------------------------------------------
renderer.setAnimationLoop(() => {
  const now = performance.now();
  controls.update(); // autoRotate 开启时由 OrbitControls 自动绕目标旋转相机
  updateLodFade(now); // 推进 LOD 淡入淡出，结束后释放旧模型
  updateLodForDistance(now); // 按相机距离选择高 / 中 / 低模
  renderer.render(scene, camera);
  if (editingBrand) updateBrandOverlay();

  if (!firstFrameRendered && model && lodState.scene) {
    firstFrameRendered = true;
    window.__SCENE_READY__ = true;
    if (bootTip) bootTip.remove();
    maybeAutoOpenTutorial();
  }
});

// ------------------------------------------------------------
// 14. 自适应：窗口缩放 / 手机转屏 / 面板换位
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
  if (editingBrand) updateBrandOverlay();
}

new ResizeObserver(handleResize).observe(viewer);
window.addEventListener('resize', handleResize);

// ------------------------------------------------------------
// 15. 全局快捷键（互不冲突，避开浏览器保留组合键）
// ------------------------------------------------------------
const SHORTCUTS = [
  { keys: 'E', label: '进入 / 退出画布编辑' },
  { keys: 'Enter', label: '完成画布编辑' },
  { keys: 'Esc', label: '取消编辑 / 关闭教程' },
  { keys: 'Ctrl / ⌘ + Z', label: '撤销（编辑中）' },
  { keys: 'Ctrl / ⌘ + Shift + Z', label: '重做（编辑中）' },
  { keys: 'F', label: '正面复位视角' },
  { keys: 'R', label: '自动旋转 开 / 关' },
  { keys: 'H', label: '品牌显示 / 隐藏' },
  { keys: 'B', label: '双面显示 开 / 关' },
  { keys: 'L', label: '两面联动 开 / 关' },
  { keys: 'C', label: '当前面居中对齐' },
  { keys: '方向键', label: '微调位置 0.5 cm' },
  { keys: 'Shift + 方向键', label: '微调位置 2 cm' },
  { keys: '? / F1', label: '操作教程与快捷键' }
];

function isTypingTarget(el) {
  if (!el) return false;
  return el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable;
}

window.addEventListener('keydown', (e) => {
  const modalOpen = !tutorialModal.hidden;
  if (e.key === 'Escape') {
    if (modalOpen) { e.preventDefault(); closeTutorial(false); return; }
    if (editingBrand) { e.preventDefault(); exitBrandEdit(true); }
    return;
  }
  if (e.key === '?' || e.key === 'F1') {
    e.preventDefault();
    openTutorial();
    return;
  }
  if (modalOpen || isTypingTarget(document.activeElement)) return;

  const mod = e.ctrlKey || e.metaKey;
  const k = e.key.toLowerCase();
  if (mod && k === 'z') {
    if (!editingBrand) return;
    e.preventDefault();
    if (e.shiftKey) beRedoBtn.click();
    else beUndoBtn.click();
    return;
  }
  if (mod && k === 'y') {
    if (!editingBrand) return;
    e.preventDefault();
    beRedoBtn.click();
    return;
  }
  if (mod || e.altKey) return; // 不拦截其他浏览器快捷键

  if (k === 'enter' && editingBrand) { e.preventDefault(); beDoneBtn.click(); return; }
  if (k === 'e') { e.preventDefault(); editingBrand ? exitBrandEdit(false) : enterBrandEdit(); return; }
  if (k === 'f') { e.preventDefault(); frontViewBtn.click(); return; }
  if (k === 'r') { e.preventDefault(); autoRotateBtn.click(); return; }
  if (k === 'h') { e.preventDefault(); brandToggle.click(); return; }
  if (k === 'b') { e.preventDefault(); brandDoubleToggle.click(); return; }
  if (k === 'l') {
    if (!state.brandShared.doubleSided) return;
    e.preventDefault();
    brandLinkToggle.click();
    return;
  }
  if (k === 'c' && editingBrand) { e.preventDefault(); centerBrandActive(); return; }
  if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(k) && editingBrand) {
    e.preventDefault();
    const stepCm = e.shiftKey ? 2 : 0.5;
    // 方向键按「当前屏幕方向」移动，正反面、水平旋转或翻转状态下都符合直觉
    const sx = k === 'arrowleft' ? -1 : k === 'arrowright' ? 1 : 0;
    const sy = k === 'arrowup' ? -1 : k === 'arrowdown' ? 1 : 0; // 屏幕 y 向下为正
    const P0 = pivotLocalToScreen(0, 0);
    const Px = pivotLocalToScreen(1, 0);
    const Py = pivotLocalToScreen(0, 1);
    const pax = { x: Px.x - P0.x, y: Px.y - P0.y };
    const pay = { x: Py.x - P0.x, y: Py.y - P0.y };
    const pdet = pax.x * pay.y - pax.y * pay.x;
    let dx = 0;
    let dy = 0;
    if (Math.abs(pdet) > 1e-6) {
      let du = (sx * pay.y - sy * pay.x) / pdet;
      let dv = (pax.x * sy - pax.y * sx) / pdet;
      const len = Math.hypot(du, dv) || 1;
      du /= len;
      dv /= len;
      dx = round2(du * stepCm);
      dy = round2(dv * stepCm);
    }
    const sides = state.brandShared.linkMove ? ['front', 'back'] : [state.brandSide];
    for (const side of sides) {
      const b = state.brandFaces[side];
      const nx = round2(b.offsetX + dx);
      const ny = round2(b.offsetY + dy);
      b.offsetX = Math.abs(nx) <= CENTER_SNAP_CM && Math.abs(nx) < Math.abs(b.offsetX) ? 0 : nx;
      b.offsetY = Math.abs(ny) <= CENTER_SNAP_CM && Math.abs(ny) < Math.abs(b.offsetY) ? 0 : ny;
    }
    setCenterSnapFeedback(state.brand.offsetX === 0 && dx !== 0, state.brand.offsetY === 0 && dy !== 0);
    applyBrandPlacement();
    updateBrandOverlay();
    pushBrandHistory();
  }
});

// ------------------------------------------------------------
// 16. 分步操作教程（首次进入自动弹出，可跳过，随时从顶部按钮调出）
// ------------------------------------------------------------
const tutorialModal = document.getElementById('tutorial-modal');
const tutorialBackdrop = document.getElementById('tutorial-backdrop');
const tutorialCallout = document.getElementById('tutorial-callout');
const tutorialKicker = document.getElementById('tutorial-kicker');
const tutorialTitle = document.getElementById('tutorial-title');
const tutorialDesc = document.getElementById('tutorial-desc');
const tutorialExtra = document.getElementById('tutorial-extra');
const tutorialHint = document.getElementById('tutorial-hint');
const tutorialPrevBtn = document.getElementById('tutorial-prev');
const tutorialNextBtn = document.getElementById('tutorial-next');
const tutorialSkipBtn = document.getElementById('tutorial-skip');
const tutorialCloseBtn = document.getElementById('tutorial-close');
const tutorialDontShow = document.getElementById('tutorial-dont-show');
const TUTORIAL_STORAGE_KEY = 'guardrail_tutorial_seen';

const TUTORIAL_STEPS = [
  {
    title: '调整产品尺寸',
    target: 'section[aria-labelledby="group-size"]',
    desc: '右侧面板顶部是「尺寸参数」。\n① 拖动滑块或直接在数值框输入厘米数，可单独调整长度、宽度、高度；\n② 上方「等比例」开关打开后，三项按同一倍数同步缩放；\n③ 点「部件细节 · 精细调整」还能展开面板高度、离地高度、圆管粗细、圆弧半径等 10 项细部参数（最小 1 mm）。'
  },
  {
    title: '配色、色卡与产品工艺',
    target: 'section[aria-labelledby="group-color"]',
    desc: '① 直接点击模型上的部件即可选中（默认选中边框）：边框 / 底座会金色高亮，也可用「选中部件」切换；\n② 黑 / 白 / 金预设与「导入色卡 · RAL 色号」只修改当前选中的部件，支持按色号搜索、上传自己的色卡图；\n③「边框颜色」「面板颜色」可分别精确微调两个部件；\n④「产品工艺」中的金属度、粗糙度、透明度作用于整个产品；相机拉近 / 拉远会自动切换高 / 中 / 低模，兼顾清晰与流畅。'
  },
  {
    title: '品牌标识：双面与正反面独立',
    target: 'section[aria-labelledby="group-brand"]',
    desc: '展开「品牌标识 · 字体 / LOGO」并打开「显示」：\n① 输入中英文标识或上传自己的 LOGO，可设置字体（支持读取本机字体）、字重、颜色与最外围长宽，并可锁定等比例；\n② 打开「双面」后，可切换「正面 / 背面」分别设置不同的文字或 LOGO；\n③「两面位置联动」默认关闭，移动一面时另一面不会跟着动；需要同步时再打开联动，或用「将当前面复制到另一面」。'
  },
  {
    title: '像 PS 一样直接在预览里调整',
    target: '#brand-edit-btn',
    desc: '点画布左下「编辑字体/LOGO」（或按 E，也可以直接点击面板上的品牌）进入自由变换：\n① 拖动框内移动，拖四角等比缩放，拖边中点单轴缩放，拖上方圆点旋转；正反面各自独立移动，可开启「两面位置联动」同步；\n② 旋转接近 0° / 90° / 180° / 270° / 360° 自动磁吸正位；移动接近可印区域中心自动磁吸居中，也可点工具栏 ⊕ 或按 C 一键居中；\n③ 底部小工具栏支持撤销、重做、重置变换、水平翻转、居中、取消、完成；\n④ 点击选框外的空白区域也可以直接完成并取消选中（Enter 完成、Esc 取消、Ctrl/⌘+Z 撤销）。'
  },
  {
    title: '视角、自动旋转与快捷键',
    target: '#front-view-btn',
    desc: '①「正面复位」一键把视角对准模型正面（F）；\n②「自动旋转」自由开关绕模型旋转展示（R）；\n③「水平旋转」滑块可转到背面查看双面效果；\n④ 按 ? 或 F1 随时调出本教程，下一页是完整快捷键清单。'
  },
  {
    title: '快捷键速查',
    target: '#tutorial-btn',
    desc: '以下快捷键互不冲突，输入框内输入文字时自动暂停响应；按 ? 或 F1 可随时再次查看。',
    shortcuts: true
  }
];

let tutorialIndex = 0;
let tutorialHighlightEl = null;

// 在目标区域附近给云框定位：优先放右侧，其次左侧、上方、下方，并限制在视口内
function positionTutorialCallout(target) {
  const isMobile = window.innerWidth <= 768;
  tutorialCallout.classList.remove('is-left', 'is-right', 'is-above', 'is-below');
  if (!target || isMobile) {
    tutorialCallout.style.left = '';
    tutorialCallout.style.top = '';
    tutorialCallout.style.bottom = '';
    return;
  }
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const r = target.getBoundingClientRect();
  const cw = tutorialCallout.offsetWidth || 356;
  const ch = tutorialCallout.offsetHeight || 260;
  const gap = 16;
  const pad = 12;
  const spaceRight = vw - r.right - gap;
  const spaceLeft = r.left - gap;
  const spaceBelow = vh - r.bottom - gap;
  const spaceAbove = r.top - gap;
  let place;
  let left;
  let top;
  if (spaceRight >= cw) {
    place = 'is-right';
    left = r.right + gap;
    top = r.top + r.height / 2 - ch / 2;
  } else if (spaceLeft >= cw) {
    place = 'is-left';
    left = r.left - gap - cw;
    top = r.top + r.height / 2 - ch / 2;
  } else if (spaceAbove >= ch || spaceBelow < ch) {
    place = 'is-above';
    left = r.left + r.width / 2 - cw / 2;
    top = r.top - gap - ch;
  } else {
    place = 'is-below';
    left = r.left + r.width / 2 - cw / 2;
    top = r.bottom + gap;
  }
  left = Math.max(pad, Math.min(vw - cw - pad, left));
  top = Math.max(pad, Math.min(vh - ch - pad, top));
  tutorialCallout.classList.add(place);
  tutorialCallout.style.left = left + 'px';
  tutorialCallout.style.top = top + 'px';
  tutorialCallout.style.bottom = 'auto';
  if (place === 'is-left' || place === 'is-right') {
    const ay = Math.max(20, Math.min(ch - 20, r.top + r.height / 2 - top));
    tutorialCallout.style.setProperty('--arrow-y', ay + 'px');
  } else {
    const ax = Math.max(20, Math.min(cw - 20, r.left + r.width / 2 - left));
    tutorialCallout.style.setProperty('--arrow-x', ax + 'px');
  }
}

// 在遮罩上挖出目标区域的「聚光洞」，让目标保持明亮且可直接点击
function updateTutorialSpotlight() {
  const target = tutorialHighlightEl;
  if (!target) {
    tutorialBackdrop.style.clipPath = '';
    positionTutorialCallout(null);
    return;
  }
  const r = target.getBoundingClientRect();
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const p = 6;
  const l = Math.max(0, Math.min(vw, r.left - p));
  const t = Math.max(0, Math.min(vh, r.top - p));
  const rr = Math.max(0, Math.min(vw, r.right + p));
  const b = Math.max(0, Math.min(vh, r.bottom + p));
  tutorialBackdrop.style.clipPath =
    `polygon(evenodd, 0px 0px, ${vw}px 0px, ${vw}px ${vh}px, 0px ${vh}px, 0px 0px, ` +
    `${l}px ${t}px, ${l}px ${b}px, ${rr}px ${b}px, ${rr}px ${t}px, ${l}px ${t}px)`;
  positionTutorialCallout(target);
}

function refreshTutorialLayout() {
  if (tutorialModal.hidden) return;
  updateTutorialSpotlight();
}

function renderTutorialStep() {
  const step = TUTORIAL_STEPS[tutorialIndex];
  const isLast = tutorialIndex === TUTORIAL_STEPS.length - 1;
  tutorialKicker.textContent = `新手引导 · ${tutorialIndex + 1} / ${TUTORIAL_STEPS.length}`;
  tutorialTitle.textContent = step.title;
  tutorialDesc.textContent = step.desc;
  tutorialExtra.innerHTML = step.shortcuts
    ? '<div class="tutorial-shortcut-grid">' + SHORTCUTS.map((s) =>
        `<div class="tutorial-shortcut-row"><span>${s.label}</span><kbd>${s.keys}</kbd></div>`).join('') + '</div>'
    : '';
  tutorialHint.textContent = isLast ? '点击高亮区域或「完成」结束教程' : '点击高亮区域，或按「下一步」继续';
  tutorialPrevBtn.disabled = tutorialIndex === 0;
  tutorialNextBtn.textContent = isLast ? '完成' : '下一步';
  tutorialCallout.classList.toggle('is-shortcuts', !!step.shortcuts);

  if (tutorialHighlightEl) tutorialHighlightEl.classList.remove('tutorial-highlight');
  const target = step.target ? document.querySelector(step.target) : null;
  tutorialHighlightEl = target;
  tutorialExtra.hidden = !step.shortcuts;
  if (target) {
    target.classList.add('tutorial-highlight');
    const rect = target.getBoundingClientRect();
    if (rect.top < 10 || rect.bottom > window.innerHeight - 10 || rect.left < 0 || rect.right > window.innerWidth) {
      target.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'auto' });
    }
    // 气泡内容高度变化后再定位两次，避免首次测量偏差
    requestAnimationFrame(() => {
      updateTutorialSpotlight();
      requestAnimationFrame(updateTutorialSpotlight);
    });
  } else {
    updateTutorialSpotlight();
  }
}

function tutorialNext() {
  if (tutorialIndex < TUTORIAL_STEPS.length - 1) {
    tutorialIndex++;
    renderTutorialStep();
  } else {
    closeTutorial(false);
  }
}
function tutorialPrev() {
  if (tutorialIndex > 0) {
    tutorialIndex--;
    renderTutorialStep();
  }
}

let tutorialAutoPending = false;
function maybeAutoOpenTutorial() {
  if (tutorialAutoPending && window.__SCENE_READY__) {
    tutorialAutoPending = false;
    openTutorial(0);
  }
}

function openTutorial(index = 0) {
  tutorialAutoPending = false;
  tutorialIndex = Math.max(0, Math.min(TUTORIAL_STEPS.length - 1, index));
  tutorialModal.hidden = false;
  renderTutorialStep();
}

function closeTutorial(skip = false) {
  tutorialModal.hidden = true;
  if (tutorialHighlightEl) tutorialHighlightEl.classList.remove('tutorial-highlight');
  tutorialHighlightEl = null;
  tutorialBackdrop.style.clipPath = '';
  try {
    if (skip || tutorialDontShow.checked) localStorage.setItem(TUTORIAL_STORAGE_KEY, '1');
  } catch { /* 隐私模式下忽略存储失败 */ }
}

document.getElementById('tutorial-btn').addEventListener('click', () => openTutorial(0));
tutorialPrevBtn.addEventListener('click', tutorialPrev);
tutorialNextBtn.addEventListener('click', tutorialNext);
tutorialSkipBtn.addEventListener('click', () => closeTutorial(true));
tutorialCloseBtn.addEventListener('click', () => closeTutorial(true));
tutorialBackdrop.addEventListener('click', () => closeTutorial(true));

// 点击高亮区域本身也可以跳到下一步（捕获阶段拦截，避免误触发该区域原有按钮功能）
document.addEventListener('click', (e) => {
  if (tutorialModal.hidden) return;
  const t = e.target instanceof Element ? e.target : null;
  if (!t || t.closest('#tutorial-callout')) return;
  if (tutorialHighlightEl && (t === tutorialHighlightEl || tutorialHighlightEl.contains(t))) {
    e.preventDefault();
    e.stopPropagation();
    tutorialNext();
  }
}, true);

window.addEventListener('resize', refreshTutorialLayout);
window.addEventListener('scroll', refreshTutorialLayout, true);

// 首次进入网页、首帧渲染成功后自动弹出；跳过或勾选「不再自动弹出」后不再打扰
try {
  tutorialAutoPending = localStorage.getItem(TUTORIAL_STORAGE_KEY) !== '1';
  if (window.__SCENE_READY__) maybeAutoOpenTutorial();
} catch { /* localStorage 不可用时仍可手动打开教程 */ }

// ------------------------------------------------------------
// 17. 验收/调试钩子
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
      autoRotate: state.autoRotate,
      cameraAzimuth: Math.atan2(camera.position.x - controls.target.x, camera.position.z - controls.target.z),
      uniform: state.uniform,
      overallCm: { length: state.lengthCm, width: state.widthCm, height: state.heightCm },
      detailCm: { ...state.detailCm },
      useParametric: useParametric(),
      paramMeshCount: paramGroup ? paramGroup.children.length : 0,
      shadows: renderer.shadowMap.enabled,
      paletteCount: state.palette.length,
      ralSwatches: ralGrid.querySelectorAll('.ral-swatch').length,
      selectedPart: state.selectedPart,
      lod: {
        active: lodState.active,
        desired: lodState.desired,
        loading: lodState.loading,
        norm: round2(lodState.norm),
        currentTris: lodState.currentTris,
        baseRadius: round2(baseModelRadius),
        fadeActive: !!lodState.fade,
        loadedScenes: lodState.loadedScenes,
        disposedScenes: lodState.disposedScenes,
        disposedResources: lodState.disposedResources,
        badge: lodBadge ? lodBadge.textContent : null,
        glbChildren: glbGroup ? glbGroup.children.length : 0,
        sceneTris: (() => {
          let t = 0;
          if (lodState.scene) {
            lodState.scene.traverse((o) => {
              if (!o.isMesh || !o.geometry) return;
              const g = o.geometry;
              t += g.index ? g.index.count / 3 : ((g.attributes && g.attributes.position && g.attributes.position.count) || 0) / 3;
            });
          }
          return Math.round(t);
        })(),
        sceneMaterials: sceneMaterials(lodState.scene).length
      },
      memory: {
        geometries: renderer.info.memory.geometries,
        textures: renderer.info.memory.textures
      },
      partHighlight: {
        frame: frameMaterials.map((m) => ({ emissive: '#' + m.emissive.getHexString(), intensity: m.emissiveIntensity })),
        body: bodyMaterials.map((m) => ({ emissive: '#' + m.emissive.getHexString(), intensity: m.emissiveIntensity })),
        paramFrame: paramFrameMaterial ? '#' + paramFrameMaterial.emissive.getHexString() : null,
        paramBody: paramBodyMaterial ? '#' + paramBodyMaterial.emissive.getHexString() : null
      },
      brand: {
        ...state.brand,
        shared: { ...state.brandShared },
        activeSide: state.brandSide,
        faceOffsets: {
          front: { x: state.brandFaces.front.offsetX, y: state.brandFaces.front.offsetY, rotationDeg: state.brandFaces.front.rotationDeg, en: state.brandFaces.front.en, mode: state.brandFaces.front.mode },
          back: { x: state.brandFaces.back.offsetX, y: state.brandFaces.back.offsetY, rotationDeg: state.brandFaces.back.rotationDeg, en: state.brandFaces.back.en, mode: state.brandFaces.back.mode }
        },
        textures: { front: !!brandTextures.front, back: !!brandTextures.back },
        logoLoaded: !!logoImage,
        backLogoLoaded: !!faceLogos.back.image,
        planeCount: brandGroup ? brandGroup.children.length : 0,
        backVisible: brandBack ? brandBack.visible : null
      },
      centerSnap: { ...centerSnapState },
      panelCenterPx: panelCenterToScreen(),
      brandOuterCm: brandFront
        ? {
            length: round2(brandFront.geometry.parameters.width * 100),
            height: round2(brandFront.geometry.parameters.height * 100),
            maxLength: brandDimMax('length'),
            maxHeight: brandDimMax('height')
          }
        : null,
      brandContentBBoxPx: lastBrandBBoxPx,
      brandEditing: editingBrand,
      brandDragDet: brandDrag ? brandDrag.det : null,
      brandBasis: activeBrandPlane()
        ? (() => {
            const C = brandLocalToScreen(0, 0);
            const Px = brandLocalToScreen(1, 0);
            const Py = brandLocalToScreen(0, 1);
            return { ax: [Px.x - C.x, Px.y - C.y], ay: [Py.x - C.x, Py.y - C.y] };
          })()
        : null,
      brandHistoryIndex: brandHistoryIndex,
      brandHistoryLength: brandHistory.length,
      brandOverlayHandles: brandEditorSvg.querySelectorAll('.be-handle').length,
      logoColorProcessed: !!(logoImage && state.brand.logoColor && processedLogoCanvas),
      cameraDir: (() => {
        const v = camera.position.clone().sub(controls.target).normalize();
        return v.toArray();
      })(),
      isFrontView: (() => {
        const v = camera.position.clone().sub(controls.target).normalize();
        const f = FRONT_DIR.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), model ? model.rotation.y : 0);
        return v.dot(f) > 0.995;
      })(),
      frameColor: frameMaterials[0] ? '#' + frameMaterials[0].color.getHexString() : null,
      bodyColor: bodyMaterials[0] ? '#' + bodyMaterials[0].color.getHexString() : null,
      metalness: frameMaterials[0] ? frameMaterials[0].metalness : null,
      roughness: frameMaterials[0] ? frameMaterials[0].roughness : null,
      opacity: frameMaterials[0] ? frameMaterials[0].opacity : null,
      transparent: frameMaterials[0] ? frameMaterials[0].transparent : null,
      bodyFinish: bodyMaterials[0]
        ? { metalness: bodyMaterials[0].metalness, roughness: bodyMaterials[0].roughness, opacity: bodyMaterials[0].opacity, transparent: bodyMaterials[0].transparent }
        : null,
      rotationDeg: state.rotationDeg,
      scaleVec: model ? model.scale.toArray() : null,
      ratioText: ratioValue.textContent,
      materialNames: [...materialNames],
      bbox: box ? { min: box.min.toArray(), max: box.max.toArray(), size: size.toArray() } : null,
      target: controls.target.toArray(),
      cameraDistance: camera.position.distanceTo(controls.target),
      detailExpanded: detailToggle.getAttribute('aria-expanded') === 'true',
      brandExpanded: brandExpand.getAttribute('aria-expanded') === 'true',
      activeButton: colorOptions.querySelector('.color-btn.is-active')?.textContent.trim() ?? null,
      tutorial: {
        visible: !tutorialModal.hidden,
        index: tutorialIndex,
        total: TUTORIAL_STEPS.length,
        title: tutorialTitle.textContent,
        highlight: tutorialHighlightEl ? (tutorialHighlightEl.id || tutorialHighlightEl.getAttribute('aria-labelledby') || tutorialHighlightEl.className) : null,
        calloutRect: tutorialCallout.getBoundingClientRect().toJSON(),
        highlightRect: tutorialHighlightEl ? tutorialHighlightEl.getBoundingClientRect().toJSON() : null
      },
      loadingVisible: !!document.getElementById('boot-tip')
    };
  },
  // 把模型局部坐标（米，X=长 Y=高 Z=宽）投影为视口像素坐标，用于点击精度测试
  projectModelPoint(x, y, z) {
    if (!model) return null;
    const v = new THREE.Vector3(x, y, z);
    model.localToWorld(v);
    v.project(camera);
    const rect = renderer.domElement.getBoundingClientRect();
    return {
      x: rect.left + (v.x * 0.5 + 0.5) * rect.width,
      y: rect.top + (-v.y * 0.5 + 0.5) * rect.height
    };
  },
  // 在指定模型局部坐标做一次射线拾取（返回命中部件与最近两次命中的材质/距离）
  pickAtModelPoint(x, y, z) {
    if (!model) return null;
    const v = new THREE.Vector3(x, y, z);
    model.localToWorld(v);
    v.project(camera);
    const ndc = new THREE.Vector2(v.x, v.y);
    const root = activeGeometryRoot();
    if (!root) return null;
    const meshes = [];
    root.traverse((o) => { if (o.isMesh && o.visible && o.geometry) meshes.push(o); });
    brandRaycaster.setFromCamera(ndc, camera);
    const hits = brandRaycaster.intersectObjects(meshes, false).slice(0, 4).map((h) => ({
      mat: getHitMaterial(h)?.name || null,
      dist: Math.round(h.distance * 10000) / 10000,
      point: [Math.round(h.point.x * 1000) / 1000, Math.round(h.point.y * 1000) / 1000, Math.round(h.point.z * 1000) / 1000]
    }));
    return { part: pickPartAt(ndc), hits };
  }
};
