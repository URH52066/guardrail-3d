// ============================================================
// 护栏花箱 · 3D 定制预览（Vite + Three.js + Draco + 参数化建模）
// 功能：
//   1. DRACOLoader 加载 Draco 压缩的 models/护栏.glb，取其材质与默认外观
//   2. 13 项尺寸全部支持「滑块 + 数值输入」，统一 0.1 cm（1 mm）– 500 cm
//   3. 整体尺寸各轴独立缩放；「等比例」开启后三轴同步；细部 10 项实时重建几何
//   4. 画布悬浮按钮一键开关自动旋转（OrbitControls.autoRotate）
//   5. 品牌标识：英文/中文文字（字体、字重、颜色）或上传 LOGO，绘制成纹理贴在面板正反面
//   6. 颜色、金属度、粗糙度、水平旋转、一键重置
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

const FRAME_MATERIAL_NAME = 'box_frame';
const BODY_MATERIAL_NAME = 'box_body';
const DEFAULT_FRAME_COLOR = '#1a1a1a';
const DEFAULT_BODY_COLOR = '#e3ded3';
const DEFAULT_METALNESS = 0;
const DEFAULT_ROUGHNESS = 0.55;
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

// 品牌默认设置
const DEFAULT_BRAND = {
  visible: false,
  mode: 'text',                 // 'text' | 'logo'
  en: 'MYLOVERY',
  zh: '麦浪陶陶',
  enFont: 'Montserrat',
  zhFont: 'Noto Sans SC',
  weight: 700,
  color: '#2b2b2b',
  logoScale: 70
};

// ------------------------------------------------------------
// 1. DOM 引用
// ------------------------------------------------------------
const viewer = document.getElementById('viewer');
const bootTip = document.getElementById('boot-tip');
const autoRotateBtn = document.getElementById('auto-rotate-btn');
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

// 品牌 DOM
const brandExpand = document.getElementById('brand-expand');
const brandContent = document.getElementById('brand-content');
const brandStatus = document.getElementById('brand-status');
const brandToggle = document.getElementById('brand-toggle');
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
const logoScaleInput = document.getElementById('logo-scale');
const logoScaleValue = document.getElementById('logo-scale-value');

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
  autoRotate: false,
  lengthCm: DIM_SPECS.length.def,
  widthCm: DIM_SPECS.width.def,
  heightCm: DIM_SPECS.height.def,
  detailCm: { ...DETAIL_DEFAULTS },
  frameColor: DEFAULT_FRAME_COLOR,
  bodyColor: DEFAULT_BODY_COLOR,
  metalness: DEFAULT_METALNESS,
  roughness: DEFAULT_ROUGHNESS,
  rotationDeg: DEFAULT_ROTATION_DEG,
  brand: { ...DEFAULT_BRAND }
};

let model = null;          // 根节点：挂 glbGroup、paramGroup、brandGroup
let glbGroup = null;
let paramGroup = null;
let frameMaterials = [];
let bodyMaterials = [];
let firstFrameRendered = false;
let paramDirty = true;

// 品牌相关运行态
let brandGroup = null;
let brandFront = null;
let brandBack = null;
let brandMaterial = null;
let brandTexture = null;
let logoImage = null;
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

function rebuildParamGeometry() {
  if (!paramGroup || frameMaterials.length === 0 || bodyMaterials.length === 0) return;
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

  paramGroup.add(
    new THREE.Mesh(baseGeo, frameMaterials[0]),
    new THREE.Mesh(tubeGeo, frameMaterials[0]),
    new THREE.Mesh(panelGeo, bodyMaterials[0])
  );
  paramDirty = false;
}

// ------------------------------------------------------------
// 6. 品牌纹理：把文字或 LOGO 绘制到 CanvasTexture，贴在面板正反面
// ------------------------------------------------------------
function brandPlaneSize() {
  const d = state.detailCm;
  return {
    w: (d.panelLength / 100) * 0.86,
    h: (d.panelHeight / 100) * 0.62,
    y: (d.panelClearance + d.panelHeight / 2) / 100,
    z: (d.panelThickness / 100) / 2 + 0.002
  };
}

function updateBrandGeometry() {
  if (!brandGroup || !brandFront || !brandBack) return;
  const p = brandPlaneSize();
  const key = [p.w, p.h, p.y, p.z].map((v) => v.toFixed(5)).join('|');
  if (key === lastBrandPlaneKey) return;
  lastBrandPlaneKey = key;

  brandFront.geometry.dispose();
  brandBack.geometry.dispose();
  const geo = new THREE.PlaneGeometry(p.w, p.h);
  brandFront.geometry = geo.clone();
  brandBack.geometry = geo.clone();
  geo.dispose();
  brandFront.position.set(0, p.y, p.z);
  brandBack.position.set(0, p.y, -p.z);
  brandBack.rotation.y = Math.PI;

  // 面板尺寸变化会改变画布宽高比，重绘纹理避免拉伸
  renderBrandTexture();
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

function renderBrandTexture() {
  if (!brandMaterial) return;
  const b = state.brand;
  const p = brandPlaneSize();
  const W = 1024;
  const H = Math.max(128, Math.min(1024, Math.round(W * (p.h / Math.max(p.w, 0.001)))));

  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, W, H);

  if (b.mode === 'logo' && logoImage) {
    const maxW = W * (b.logoScale / 100);
    const maxH = H * 0.9;
    const ratio = Math.min(maxW / logoImage.width, maxH / logoImage.height);
    const dw = logoImage.width * ratio;
    const dh = logoImage.height * ratio;
    ctx.drawImage(logoImage, (W - dw) / 2, (H - dh) / 2, dw, dh);
  } else {
    const en = b.en.trim();
    const zh = b.zh.trim();
    const enFamily = `"${b.enFont}", "Montserrat", Arial, sans-serif`;
    const zhFamily = `"${b.zhFont}", "Noto Sans SC", "Microsoft YaHei", sans-serif`;
    ctx.fillStyle = b.color;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    if (en && zh) {
      fitText(ctx, en, enFamily, b.weight, W * 0.9, H * 0.24);
      ctx.fillText(en, W / 2, H * 0.35);
      // 细分隔线
      ctx.save();
      ctx.globalAlpha = 0.35;
      ctx.fillRect(W * 0.44, H * 0.52, W * 0.12, Math.max(2, H * 0.006));
      ctx.restore();
      fitText(ctx, zh, zhFamily, b.weight, W * 0.9, H * 0.17);
      ctx.fillText(zh, W / 2, H * 0.68);
    } else if (en) {
      fitText(ctx, en, enFamily, b.weight, W * 0.9, H * 0.3);
      ctx.fillText(en, W / 2, H * 0.5);
    } else if (zh) {
      fitText(ctx, zh, zhFamily, b.weight, W * 0.9, H * 0.3);
      ctx.fillText(zh, W / 2, H * 0.5);
    }
  }

  if (brandTexture) brandTexture.dispose();
  brandTexture = new THREE.CanvasTexture(canvas);
  brandTexture.colorSpace = THREE.SRGBColorSpace;
  brandTexture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  brandMaterial.map = brandTexture;
  brandMaterial.needsUpdate = true;
}

function setupBrandGroup() {
  brandMaterial = new THREE.MeshBasicMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.FrontSide,
    toneMapped: false,
    polygonOffset: true,
    polygonOffsetFactor: -2
  });
  brandFront = new THREE.Mesh(new THREE.PlaneGeometry(0.86, 0.31), brandMaterial);
  brandBack = new THREE.Mesh(new THREE.PlaneGeometry(0.86, 0.31), brandMaterial);
  brandBack.rotation.y = Math.PI;
  brandGroup = new THREE.Group();
  brandGroup.name = 'BrandDecal';
  brandGroup.add(brandFront, brandBack);
  brandGroup.visible = state.brand.visible;
  model.add(brandGroup);
  lastBrandPlaneKey = '';
  updateBrandGeometry();
}

function syncBrandUI() {
  const b = state.brand;
  brandToggle.checked = b.visible;
  brandStatus.textContent = b.visible ? '已启用' : '未启用';
  brandEnInput.value = b.en;
  brandZhInput.value = b.zh;
  brandEnFont.value = b.enFont;
  brandZhFont.value = b.zhFont;
  brandColorInput.value = b.color;
  brandColorHex.textContent = b.color.toUpperCase();
  logoScaleInput.value = String(b.logoScale);
  logoScaleValue.textContent = b.logoScale + '%';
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
  if (brandGroup) brandGroup.visible = b.visible;
}

// 品牌事件绑定
brandExpand.addEventListener('click', () => {
  const expanded = brandExpand.getAttribute('aria-expanded') === 'true';
  brandExpand.setAttribute('aria-expanded', expanded ? 'false' : 'true');
  brandContent.hidden = expanded;
});
brandToggle.addEventListener('change', () => {
  state.brand.visible = brandToggle.checked;
  syncBrandUI();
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
logoScaleInput.addEventListener('input', () => {
  state.brand.logoScale = Number(logoScaleInput.value);
  logoScaleValue.textContent = state.brand.logoScale + '%';
  renderBrandTexture();
});

function loadLogoFile(file) {
  if (!file || !file.type.startsWith('image/')) return;
  const reader = new FileReader();
  reader.onload = () => {
    const img = new Image();
    img.onload = () => {
      logoImage = img;
      logoPreviewImg.src = reader.result;
      logoPreview.hidden = false;
      state.brand.mode = 'logo';
      state.brand.visible = true;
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
  logoFile.value = '';
  logoPreview.hidden = true;
  state.brand.mode = 'text';
  syncBrandUI();
  renderBrandTexture();
});

// 网页字体加载完成后重绘一次，确保用上 Montserrat / Noto Sans SC
if (document.fonts && document.fonts.ready) {
  document.fonts.ready.then(() => renderBrandTexture());
}

// ------------------------------------------------------------
// 7. 相机取景：始终对准当前显示模型的中心
// ------------------------------------------------------------
const _box = new THREE.Box3();
const _sphere = new THREE.Sphere();
const _dir = new THREE.Vector3();

function fitCameraToModel() {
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
// 9. 自动旋转开关
// ------------------------------------------------------------
autoRotateBtn.addEventListener('click', () => {
  state.autoRotate = !state.autoRotate;
  controls.autoRotate = state.autoRotate;
  autoRotateBtn.setAttribute('aria-pressed', state.autoRotate ? 'true' : 'false');
});

// ------------------------------------------------------------
// 10. 颜色与材质工艺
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
// 11. 重置：恢复全部默认参数、颜色、品牌、自动旋转与默认视角
// ------------------------------------------------------------
function resetAll() {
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

  logoImage = null;
  logoFile.value = '';
  logoPreview.hidden = true;
  state.brand = { ...DEFAULT_BRAND };
  syncBrandUI();
  renderBrandTexture();

  camera.position.copy(controls.target).addScaledVector(VIEW_DIR, 10);
  applyModelState();
}

resetBtn.addEventListener('click', resetAll);

// ------------------------------------------------------------
// 12. 加载 GLB（Draco 解码器在本地 draco/）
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
    setupBrandGroup();
    scene.add(model);

    applyFrameColor(state.frameColor);
    applyBodyColor(state.bodyColor);
    applyFinish();
    syncBrandUI();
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
// 13. 渲染循环：首帧成功后撤掉「加载中，请稍候」
// ------------------------------------------------------------
renderer.setAnimationLoop(() => {
  controls.update(); // autoRotate 开启时由 OrbitControls 自动绕目标旋转相机
  renderer.render(scene, camera);

  if (!firstFrameRendered && model) {
    firstFrameRendered = true;
    window.__SCENE_READY__ = true;
    if (bootTip) bootTip.remove();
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
}

new ResizeObserver(handleResize).observe(viewer);
window.addEventListener('resize', handleResize);

// ------------------------------------------------------------
// 15. 验收/调试钩子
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
      brand: { ...state.brand, logoLoaded: !!logoImage, hasTexture: !!brandTexture, planeCount: brandGroup ? brandGroup.children.length : 0 },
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
      brandExpanded: brandExpand.getAttribute('aria-expanded') === 'true',
      activeButton: colorOptions.querySelector('.color-btn.is-active')?.textContent.trim() ?? null,
      loadingVisible: !!document.getElementById('boot-tip')
    };
  }
};
