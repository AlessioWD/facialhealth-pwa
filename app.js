/* FacialHealth AI — PWA (Multi-Face MediaPipe Face Mesh + Analisis Visual Kulit Lokal + Backend Opsional) */

const STORAGE_KEY = 'facialhealth_api_url';
const MAX_FACES = 5;

// DOM elements
const apiUrlInput = document.getElementById('apiUrl');
const btnCheck = document.getElementById('btnCheck');
const connStatus = document.getElementById('connStatus');
const backendPill = document.getElementById('backendPill');
const settingsMsg = document.getElementById('settingsMsg');

const emptyState = document.getElementById('emptyState');
const video = document.getElementById('video');
const preview = document.getElementById('preview');
const overlay = document.getElementById('overlay');
const scanLine = document.getElementById('scanLine');
const meshStatus = document.getElementById('meshStatus');
const faceCountBadge = document.getElementById('faceCountBadge');
const canvas = document.getElementById('canvas');

const btnStartCam = document.getElementById('btnStartCam');
const btnSwitchCam = document.getElementById('btnSwitchCam');
const btnSnap = document.getElementById('btnSnap');
const btnRetake = document.getElementById('btnRetake');
const fileInput = document.getElementById('fileInput');
const btnAnalyze = document.getElementById('btnAnalyze');
const analyzeSpinner = document.getElementById('analyzeSpinner');
const analyzeBtnText = document.getElementById('analyzeBtnText');
const analyzeMsg = document.getElementById('analyzeMsg');
const warningsDiv = document.getElementById('warnings');

const resultSection = document.getElementById('resultSection');
const multiFaceContainer = document.getElementById('multiFaceContainer');

const questionsCard = document.getElementById('questionsCard');
const questionsList = document.getElementById('questionsList');
const btnDiagnose = document.getElementById('btnDiagnose');
const serverResultCard = document.getElementById('serverResultCard');
const serverResultContent = document.getElementById('serverResultContent');

// State
let currentFacingMode = 'user'; // 'user' (depan) atau 'environment' (belakang)
let stream = null;
let selectedBlob = null;
let backendOnline = false;
let lastVisualFindings = null;

// MediaPipe state
let visionModule = null;
let videoLandmarker = null;
let imageLandmarker = null;
let drawingUtils = null;
let meshLoopId = null;
let smoothedFaces = [];
let lastCapturedLandmarks = [];
let lastCapturedDims = { w: 0, h: 0 };
const SMOOTH_ALPHA = 0.45; // Semakin kecil = lebih halus (kurangi jitter)

function resetMeshState() {
  smoothedFaces = [];
  lastCapturedLandmarks = [];
  lastCapturedDims = { w: 0, h: 0 };
  const ctx = overlay.getContext('2d');
  ctx.clearRect(0, 0, overlay.width, overlay.height);
  faceCountBadge.classList.add('hidden');
}

function smoothLandmarks(newFaces) {
  if (!newFaces || newFaces.length === 0) {
    smoothedFaces = [];
    return [];
  }
  if (smoothedFaces.length !== newFaces.length) {
    smoothedFaces = newFaces.map((face) => face.map((pt) => ({ ...pt })));
    return smoothedFaces;
  }
  for (let i = 0; i < newFaces.length; i++) {
    const prev = smoothedFaces[i];
    const curr = newFaces[i];
    if (!prev || prev.length !== curr.length) {
      smoothedFaces[i] = curr.map((pt) => ({ ...pt }));
      continue;
    }
    for (let j = 0; j < curr.length; j++) {
      prev[j].x = prev[j].x * (1 - SMOOTH_ALPHA) + curr[j].x * SMOOTH_ALPHA;
      prev[j].y = prev[j].y * (1 - SMOOTH_ALPHA) + curr[j].y * SMOOTH_ALPHA;
      prev[j].z = prev[j].z * (1 - SMOOTH_ALPHA) + curr[j].z * SMOOTH_ALPHA;
    }
  }
  return smoothedFaces;
}

// Landmark index sets untuk 6 area wajah (MediaPipe 468/478 landmarks)
const ZONE_LANDMARKS = {
  dahi: [10, 67, 69, 104, 108, 109, 151, 297, 299, 333, 337, 338],
  mata: [33, 133, 159, 145, 263, 362, 386, 374, 111, 340],
  hidung: [1, 2, 4, 5, 6, 48, 64, 195, 197, 278, 294],
  pipi: [50, 101, 118, 119, 123, 205, 280, 330, 347, 348, 352, 425],
  bibir: [0, 13, 14, 17, 61, 78, 82, 84, 291, 308, 312, 314],
  dagu: [152, 175, 176, 148, 149, 150, 377, 378, 379, 400],
};

const FACE_COLORS = ['#0284c7', '#0d9488', '#7c3aed', '#d97706', '#db2777'];

// ---------------- Utility ----------------

function normalizeUrl(url) {
  return (url || '').trim().replace(/\/+$/, '');
}

function getBaseUrl() {
  return normalizeUrl(localStorage.getItem(STORAGE_KEY) || '');
}

function setStatusMsg(text, type = 'ok') {
  if (!text) {
    analyzeMsg.classList.add('hidden');
    return;
  }
  analyzeMsg.textContent = text;
  analyzeMsg.className = `status-msg status-${type}`;
}

function setLoading(loading, label = 'Analisis Wajah') {
  btnAnalyze.disabled = loading;
  analyzeSpinner.classList.toggle('hidden', !loading);
  analyzeBtnText.textContent = loading ? 'Menganalisis...' : label;
}

function syncOverlaySize(targetEl) {
  const rect = targetEl.getBoundingClientRect();
  if (rect.width > 0 && rect.height > 0) {
    overlay.style.width = `${rect.width}px`;
    overlay.style.height = `${rect.height}px`;
  }
}

// ---------------- Backend Check (Opsional) ----------------

apiUrlInput.value = getBaseUrl();

async function checkHealth(showFeedback = true) {
  const url = normalizeUrl(apiUrlInput.value);
  if (!url) {
    backendOnline = false;
    backendPill.textContent = 'Offline';
    backendPill.className = 'pill pill-offline';
    connStatus.textContent = 'Mode Lokal Aktif';
    connStatus.className = 'badge badge-local';
    if (showFeedback) {
      settingsMsg.textContent = 'Tidak ada URL backend diisi — aplikasi berjalan penuh dalam Mode Lokal.';
    }
    return false;
  }

  localStorage.setItem(STORAGE_KEY, url);
  apiUrlInput.value = url;

  if (showFeedback) settingsMsg.textContent = 'Menguji koneksi backend...';

  try {
    if (location.protocol === 'https:' && url.startsWith('http://') && !url.includes('localhost') && !url.includes('127.0.0.1')) {
      throw new Error('Halaman HTTPS tidak dapat memanggil API HTTP biasa (Mixed Content). Gunakan URL HTTPS.');
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const resp = await fetch(`${url}/health`, { signal: controller.signal });
    clearTimeout(timer);
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);

    backendOnline = true;
    backendPill.textContent = 'Online';
    backendPill.className = 'pill pill-online';
    connStatus.textContent = 'Online + Lokal';
    connStatus.className = 'badge badge-online';
    if (showFeedback) settingsMsg.textContent = `Berhasil terhubung ke ${url}`;
    return true;
  } catch (err) {
    backendOnline = false;
    backendPill.textContent = 'Offline';
    backendPill.className = 'pill pill-offline';
    connStatus.textContent = 'Mode Lokal Aktif';
    connStatus.className = 'badge badge-local';
    if (showFeedback) {
      settingsMsg.textContent = `Backend tidak tersedia (${err.message}). Mode Lokal tetap aktif dan siap digunakan.`;
    }
    return false;
  }
}

btnCheck.addEventListener('click', () => checkHealth(true));

// ---------------- MediaPipe Init ----------------

async function ensureVisionModule() {
  if (visionModule) return visionModule;
  meshStatus.classList.remove('hidden');
  meshStatus.textContent = 'Memuat model Face Mesh...';
  visionModule = await import('https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14');
  return visionModule;
}

async function initVideoLandmarker() {
  if (videoLandmarker) return true;
  try {
    const { FaceLandmarker, FilesetResolver, DrawingUtils } = await ensureVisionModule();
    const vision = await FilesetResolver.forVisionTasks(
      'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm'
    );
    videoLandmarker = await FaceLandmarker.createFromOptions(vision, {
      baseOptions: {
        modelAssetPath:
          'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task',
        delegate: 'GPU',
      },
      runningMode: 'VIDEO',
      numFaces: MAX_FACES,
      minFaceDetectionConfidence: 0.55,
      minFacePresenceConfidence: 0.55,
      minTrackingConfidence: 0.55,
    });
    drawingUtils = new DrawingUtils(overlay.getContext('2d'));
    return true;
  } catch (err) {
    meshStatus.textContent = `Face Mesh gagal dimuat: ${err.message}`;
    return false;
  }
}

async function initImageLandmarker() {
  if (imageLandmarker) return true;
  try {
    const { FaceLandmarker, FilesetResolver, DrawingUtils } = await ensureVisionModule();
    const vision = await FilesetResolver.forVisionTasks(
      'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm'
    );
    imageLandmarker = await FaceLandmarker.createFromOptions(vision, {
      baseOptions: {
        modelAssetPath:
          'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task',
        delegate: 'CPU',
      },
      runningMode: 'IMAGE',
      numFaces: MAX_FACES,
      minFaceDetectionConfidence: 0.5,
      minFacePresenceConfidence: 0.5,
    });
    if (!drawingUtils) {
      drawingUtils = new DrawingUtils(overlay.getContext('2d'));
    }
    return true;
  } catch (err) {
    meshStatus.textContent = `Face Mesh gagal dimuat: ${err.message}`;
    return false;
  }
}

function getFaceBounds(landmarks, w, h, padRatio = 0.14) {
  let minX = w, minY = h, maxX = 0, maxY = 0;
  for (const pt of landmarks) {
    const x = pt.x * w;
    const y = pt.y * h;
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }
  const padX = (maxX - minX) * padRatio;
  const padY = (maxY - minY) * padRatio;
  minX = Math.max(0, Math.floor(minX - padX));
  minY = Math.max(0, Math.floor(minY - padY));
  maxX = Math.min(w, Math.ceil(maxX + padX));
  maxY = Math.min(h, Math.ceil(maxY + padY));
  return { x: minX, y: minY, w: Math.max(1, maxX - minX), h: Math.max(1, maxY - minY) };
}

function drawAllFaces(faceLandmarksList, w, h, targetEl) {
  overlay.width = w;
  overlay.height = h;
  syncOverlaySize(targetEl);
  const ctx = overlay.getContext('2d');
  ctx.clearRect(0, 0, w, h);

  if (!faceLandmarksList || !faceLandmarksList.length || !visionModule || !drawingUtils) {
    faceCountBadge.classList.add('hidden');
    return;
  }

  const { FaceLandmarker } = visionModule;
  faceCountBadge.textContent = `${faceLandmarksList.length} wajah`;
  faceCountBadge.classList.remove('hidden');

  faceLandmarksList.forEach((face, idx) => {
    const color = FACE_COLORS[idx % FACE_COLORS.length];
    drawingUtils.drawConnectors(face, FaceLandmarker.FACE_LANDMARKS_TESSELATION, {
      color: 'rgba(56, 189, 248, 0.28)',
      lineWidth: 0.7,
    });
    drawingUtils.drawConnectors(face, FaceLandmarker.FACE_LANDMARKS_FACE_OVAL, {
      color,
      lineWidth: 2,
    });
    drawingUtils.drawConnectors(face, FaceLandmarker.FACE_LANDMARKS_RIGHT_EYE, {
      color: '#22c55e',
      lineWidth: 1.5,
    });
    drawingUtils.drawConnectors(face, FaceLandmarker.FACE_LANDMARKS_LEFT_EYE, {
      color: '#22c55e',
      lineWidth: 1.5,
    });
    if (FaceLandmarker.FACE_LANDMARKS_RIGHT_IRIS) {
      drawingUtils.drawConnectors(face, FaceLandmarker.FACE_LANDMARKS_RIGHT_IRIS, {
        color: '#38bdf8',
        lineWidth: 1.3,
      });
    }
    if (FaceLandmarker.FACE_LANDMARKS_LEFT_IRIS) {
      drawingUtils.drawConnectors(face, FaceLandmarker.FACE_LANDMARKS_LEFT_IRIS, {
        color: '#38bdf8',
        lineWidth: 1.3,
      });
    }
    if (FaceLandmarker.FACE_LANDMARKS_RIGHT_EYEBROW) {
      drawingUtils.drawConnectors(face, FaceLandmarker.FACE_LANDMARKS_RIGHT_EYEBROW, {
        color: '#0ea5e9',
        lineWidth: 1.3,
      });
    }
    if (FaceLandmarker.FACE_LANDMARKS_LEFT_EYEBROW) {
      drawingUtils.drawConnectors(face, FaceLandmarker.FACE_LANDMARKS_LEFT_EYEBROW, {
        color: '#0ea5e9',
        lineWidth: 1.3,
      });
    }
    drawingUtils.drawConnectors(face, FaceLandmarker.FACE_LANDMARKS_LIPS, {
      color: '#ec4899',
      lineWidth: 1.5,
    });

    // Bounding label per orang
    const b = getFaceBounds(face, w, h, 0.08);
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(1.5, w / 420);
    ctx.setLineDash([6, 4]);
    ctx.strokeRect(b.x, b.y, b.w, b.h);
    ctx.setLineDash([]);

    const label = `Wajah ${idx + 1}`;
    const fontSize = Math.max(12, Math.round(w / 38));
    ctx.font = `600 ${fontSize}px system-ui, sans-serif`;
    const tw = ctx.measureText(label).width + 12;
    const th = fontSize + 8;
    const ly = Math.max(0, b.y - th);
    ctx.fillStyle = color;
    ctx.fillRect(b.x, ly, tw, th);
    ctx.fillStyle = '#ffffff';
    ctx.fillText(label, b.x + 6, ly + fontSize);
    ctx.restore();
  });
}

function stopCamera() {
  if (meshLoopId) {
    cancelAnimationFrame(meshLoopId);
    meshLoopId = null;
  }
  scanLine.classList.add('hidden');
  if (stream) {
    stream.getTracks().forEach((t) => t.stop());
    stream = null;
  }
  video.srcObject = null;
  smoothedFaces = [];
}

function startMeshLoop() {
  if (meshLoopId) cancelAnimationFrame(meshLoopId);
  scanLine.classList.remove('hidden');
  let lastVideoTime = -1;

  const tick = () => {
    if (!stream) return;
    if (!video.paused && !video.ended && videoLandmarker && video.currentTime !== lastVideoTime && video.videoWidth > 0) {
      lastVideoTime = video.currentTime;
      const res = videoLandmarker.detectForVideo(video, performance.now());
      const stableFaces = smoothLandmarks(res.faceLandmarks);
      drawAllFaces(stableFaces, video.videoWidth, video.videoHeight, video);
      const count = stableFaces.length;
      meshStatus.textContent = count > 0
        ? `${count} wajah terdeteksi (non-mirror)`
        : 'Arahkan wajah ke kamera...';
    }
    meshLoopId = requestAnimationFrame(tick);
  };
  tick();
}

// ---------------- Camera & File Actions ----------------

async function openCamera() {
  stopCamera();
  resetMeshState();
  selectedBlob = null;
  btnAnalyze.disabled = true;
  if (btnRetake) btnRetake.classList.add('hidden');
  setStatusMsg('');
  warningsDiv.innerHTML = '';
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: { ideal: currentFacingMode },
        width: { ideal: 1280 },
        height: { ideal: 720 },
      },
      audio: false,
    });
    video.srcObject = stream;
    try { await video.play(); } catch (_) {}
    emptyState.classList.add('hidden');
    preview.classList.add('hidden');
    video.classList.remove('hidden');
    btnSnap.classList.remove('hidden');
    btnSwitchCam.classList.remove('hidden');
    meshStatus.classList.remove('hidden');
    await initVideoLandmarker();
    video.addEventListener('loadeddata', () => syncOverlaySize(video), { once: true });
    startMeshLoop();
  } catch (err) {
    setStatusMsg(`Kamera tidak dapat diakses: ${err.message}. Pastikan izin kamera diizinkan.`, 'err');
  }
}

btnStartCam.addEventListener('click', openCamera);

if (btnRetake) {
  btnRetake.addEventListener('click', openCamera);
}

btnSwitchCam.addEventListener('click', () => {
  currentFacingMode = currentFacingMode === 'user' ? 'environment' : 'user';
  openCamera();
});

btnSnap.addEventListener('click', () => {
  if (!video.videoWidth || !video.videoHeight) return;

  // Capture frame terbaru dalam orientasi asli (tanpa mirror)
  const capW = video.videoWidth;
  const capH = video.videoHeight;
  canvas.width = capW;
  canvas.height = capH;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(video, 0, 0, capW, capH);

  // Bekukan landmark Face Mesh dari frame yang sama (deep copy)
  const frozenFaces = smoothedFaces.map((face) => face.map((pt) => ({ ...pt })));

  canvas.toBlob((blob) => {
    if (!blob) return;
    selectedBlob = blob;
    lastCapturedLandmarks = frozenFaces;
    lastCapturedDims = { w: capW, h: capH };

    stopCamera();
    video.classList.add('hidden');
    btnSnap.classList.add('hidden');
    btnSwitchCam.classList.add('hidden');
    if (btnRetake) btnRetake.classList.remove('hidden');

    const url = URL.createObjectURL(blob);
    preview.onload = () => {
      syncOverlaySize(preview);
      if (lastCapturedLandmarks.length > 0) {
        drawAllFaces(lastCapturedLandmarks, lastCapturedDims.w, lastCapturedDims.h, preview);
        meshStatus.textContent = `${lastCapturedLandmarks.length} wajah terkunci pada foto`;
      } else {
        overlay.getContext('2d').clearRect(0, 0, overlay.width, overlay.height);
        meshStatus.textContent = 'Foto diambil — tekan Analisis Wajah';
      }
    };
    preview.src = url;
    preview.classList.remove('hidden');
    btnAnalyze.disabled = false;
    setStatusMsg('Foto berhasil diambil. Face Mesh tetap ditampilkan pada foto.', 'ok');
  }, 'image/jpeg', 0.92);
});

fileInput.addEventListener('change', (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  stopCamera();
  resetMeshState();
  selectedBlob = file;
  const url = URL.createObjectURL(file);
  preview.onload = () => {
    syncOverlaySize(preview);
  };
  preview.src = url;
  emptyState.classList.add('hidden');
  video.classList.add('hidden');
  btnSnap.classList.add('hidden');
  btnSwitchCam.classList.add('hidden');
  if (btnRetake) btnRetake.classList.remove('hidden');
  preview.classList.remove('hidden');
  meshStatus.classList.remove('hidden');
  meshStatus.textContent = 'Foto diunggah — siap dianalisis';
  btnAnalyze.disabled = false;
  setStatusMsg('Foto berhasil dipilih. Tekan "Analisis Wajah".', 'ok');
});

window.addEventListener('resize', () => {
  if (!video.classList.contains('hidden')) {
    syncOverlaySize(video);
  } else if (!preview.classList.contains('hidden')) {
    syncOverlaySize(preview);
    if (lastCapturedLandmarks.length > 0 && lastCapturedDims.w > 0) {
      drawAllFaces(lastCapturedLandmarks, lastCapturedDims.w, lastCapturedDims.h, preview);
    }
  }
});

// ---------------- Analisis Piksel Kulit & Area Wajah ----------------

function sampleRegionStats(imgData, w, h, landmarks, indices, radius = 6) {
  let sumR = 0, sumG = 0, sumB = 0, sumL = 0;
  let sumHighlight = 0, sumDarkSpot = 0, sumRed = 0;
  let count = 0;
  const lumList = [];
  const data = imgData.data;

  for (const idx of indices) {
    const pt = landmarks[idx];
    if (!pt) continue;
    const cx = Math.round(pt.x * w);
    const cy = Math.round(pt.y * h);

    for (let dy = -radius; dy <= radius; dy += 2) {
      for (let dx = -radius; dx <= radius; dx += 2) {
        const x = cx + dx;
        const y = cy + dy;
        if (x < 0 || y < 0 || x >= w || y >= h) continue;
        const p = (y * w + x) * 4;
        const r = data[p];
        const g = data[p + 1];
        const b = data[p + 2];
        const lum = 0.299 * r + 0.587 * g + 0.114 * b;
        sumR += r;
        sumG += g;
        sumB += b;
        sumL += lum;
        sumRed += r - (g + b) * 0.5;
        if (lum > 218) sumHighlight++;
        lumList.push(lum);
        count++;
      }
    }
  }

  if (count === 0) return null;

  const meanL = sumL / count;
  const meanR = sumR / count;
  const meanG = sumG / count;
  const meanB = sumB / count;
  const redness = sumRed / count;
  const highlightRatio = sumHighlight / count;

  let variance = 0;
  for (const l of lumList) {
    const d = l - meanL;
    variance += d * d;
    if (l < meanL - 28) sumDarkSpot++;
  }
  const stdDev = Math.sqrt(variance / count);
  const darkSpotRatio = sumDarkSpot / count;

  return { meanR, meanG, meanB, meanL, redness, highlightRatio, stdDev, darkSpotRatio };
}

function measureImageQuality(imgData, w, h, bounds) {
  const data = imgData.data;
  let sumL = 0, count = 0;
  let edgeSum = 0, edgeCount = 0;

  const step = Math.max(1, Math.floor(Math.min(bounds.w, bounds.h) / 60));
  for (let y = bounds.y + step; y < bounds.y + bounds.h - step; y += step) {
    for (let x = bounds.x + step; x < bounds.x + bounds.w - step; x += step) {
      const p = (y * w + x) * 4;
      const lum = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
      sumL += lum;
      count++;

      const pRight = (y * w + (x + step)) * 4;
      const pDown = ((y + step) * w + x) * 4;
      const lumR = 0.299 * data[pRight] + 0.587 * data[pRight + 1] + 0.114 * data[pRight + 2];
      const lumD = 0.299 * data[pDown] + 0.587 * data[pDown + 1] + 0.114 * data[pDown + 2];
      edgeSum += Math.abs(lum - lumR) + Math.abs(lum - lumD);
      edgeCount++;
    }
  }

  const brightness = count ? sumL / count : 0;
  const sharpness = edgeCount ? edgeSum / edgeCount : 0;
  return { brightness, sharpness };
}

function analyzeSingleFace(sourceCanvas, imgData, landmarks, faceIndex) {
  const w = sourceCanvas.width;
  const h = sourceCanvas.height;
  const bounds = getFaceBounds(landmarks, w, h, 0.16);
  const quality = measureImageQuality(imgData, w, h, bounds);

  // Thumbnail crop wajah
  const crop = document.createElement('canvas');
  crop.width = 160;
  crop.height = 160;
  crop.getContext('2d').drawImage(sourceCanvas, bounds.x, bounds.y, bounds.w, bounds.h, 0, 0, 160, 160);
  const thumbUrl = crop.toDataURL('image/jpeg', 0.85);

  const radius = Math.max(4, Math.round(Math.min(bounds.w, bounds.h) / 45));
  const zones = {};
  for (const [name, idxs] of Object.entries(ZONE_LANDMARKS)) {
    zones[name] = sampleRegionStats(imgData, w, h, landmarks, idxs, radius);
  }

  const skinRefs = [zones.dahi, zones.pipi, zones.hidung, zones.dagu].filter(Boolean);
  const avg = (key) => skinRefs.reduce((a, z) => a + z[key], 0) / (skinRefs.length || 1);

  const meanHighlight = avg('highlightRatio');
  const meanRedness = avg('redness');
  const meanStdDev = avg('stdDev');
  const meanDarkSpot = avg('darkSpotRatio');

  // Klasifikasi deskriptif transparan berbasis ambang piksel
  const oilinessLabel = meanHighlight > 0.12
    ? 'Cenderung Berminyak'
    : meanHighlight < 0.015 && meanStdDev > 16
      ? 'Indikasi Kering / Kasar'
      : 'Normal / Seimbang';

  const rednessLabel = meanRedness > 42
    ? 'Kemerahan Terlihat Tinggi'
    : meanRedness > 26
      ? 'Kemerahan Ringan'
      : 'Merata / Minimal';

  const spotLabel = meanDarkSpot > 0.08
    ? 'Noda/Bayangan Cukup Terlihat'
    : meanDarkSpot > 0.03
      ? 'Sedikit Bintik/Bayangan'
      : 'Tampak Bersih / Merata';

  const textureLabel = meanStdDev > 26
    ? 'Tekstur Tampak Kasar / Bervariasi'
    : meanStdDev > 16
      ? 'Tekstur Sedang'
      : 'Tekstur Tampak Halus';

  const lowQuality = quality.brightness < 55 || quality.brightness > 225 || quality.sharpness < 7;

  return {
    faceIndex,
    thumbUrl,
    bounds,
    quality,
    lowQuality,
    summary: {
      oiliness: {
        label: oilinessLabel,
        value: `Kilau ${(meanHighlight * 100).toFixed(1)}%`,
        pct: Math.min(100, Math.round((meanHighlight / 0.2) * 100)),
        warn: meanHighlight > 0.12,
      },
      redness: {
        label: rednessLabel,
        value: `Indeks ${meanRedness.toFixed(1)}`,
        pct: Math.min(100, Math.round((Math.max(0, meanRedness) / 60) * 100)),
        warn: meanRedness > 42,
      },
      spots: {
        label: spotLabel,
        value: `Area gelap ${(meanDarkSpot * 100).toFixed(1)}%`,
        pct: Math.min(100, Math.round((meanDarkSpot / 0.15) * 100)),
        warn: meanDarkSpot > 0.08,
      },
      texture: {
        label: textureLabel,
        value: `Variasi σ ${meanStdDev.toFixed(1)}`,
        pct: Math.min(100, Math.round((meanStdDev / 40) * 100)),
        warn: meanStdDev > 26,
      },
    },
    zones,
  };
}

function describeZone(name, z) {
  if (!z) return { status: 'Tidak terbaca', desc: 'Area tidak terlihat jelas pada foto.' };
  const notes = [];
  if (z.highlightRatio > 0.14) notes.push('tampak kilap berlebih (potensi minyak)');
  if (z.redness > 38) notes.push('kemerahan terlihat');
  if (z.darkSpotRatio > 0.06) notes.push('ada perbedaan warna/bayangan lokal');
  if (z.stdDev > 25) notes.push('tekstur kurang merata');

  if (notes.length === 0) {
    return { status: 'Cukup merata', desc: `Kecerahan ${z.meanL.toFixed(0)}/255, warna & tekstur relatif merata.` };
  }
  return { status: 'Perlu perhatian', desc: `Teramati: ${notes.join(', ')}.` };
}

function renderFaceCards(results) {
  multiFaceContainer.innerHTML = '';

  const zoneLabels = {
    dahi: 'Area Dahi',
    mata: 'Area Sekitar Mata',
    hidung: 'Area Hidung',
    pipi: 'Area Pipi',
    bibir: 'Area Bibir',
    dagu: 'Area Dagu',
  };

  for (const r of results) {
    const card = document.createElement('article');
    card.className = 'card';

    const qualityPill = r.lowQuality
      ? '<span class="pill pill-warn">Kualitas Terbatas</span>'
      : '<span class="pill pill-online">Kualitas Baik</span>';

    const zoneHtml = Object.entries(zoneLabels)
      .map(([key, label]) => {
        const info = describeZone(key, r.zones[key]);
        return `
          <div class="zone-item">
            <div class="zone-top">
              <strong>${label}</strong>
              <span class="pill ${info.status === 'Cukup merata' ? 'pill-info' : 'pill-warn'}">${info.status}</span>
            </div>
            <p class="zone-desc">${info.desc}</p>
          </div>`;
      })
      .join('');

    card.innerHTML = `
      <div class="face-card-header">
        <h2>Hasil Analisis — Wajah ${r.faceIndex + 1}</h2>
        ${qualityPill}
      </div>

      <div class="face-preview-wrap">
        <img class="face-thumb" src="${r.thumbUrl}" alt="Wajah ${r.faceIndex + 1}" />
        <div>
          <h3>Ringkasan Kualitas Gambar</h3>
          <p class="muted">
            Kecerahan rata-rata: <strong>${r.quality.brightness.toFixed(0)}/255</strong><br/>
            Ketajaman (gradien tepi): <strong>${r.quality.sharpness.toFixed(1)}</strong><br/>
            Resolusi area wajah: <strong>${r.bounds.w}×${r.bounds.h} px</strong>
          </p>
        </div>
      </div>

      <h3>A. Indikator Kondisi Kulit (Visual)</h3>
      <div class="grid">
        <div class="metric">
          <div class="label">Kelembapan / Minyak</div>
          <div class="value">${r.summary.oiliness.label}</div>
          <div class="sub">${r.summary.oiliness.value}</div>
          <div class="progress-track"><div class="progress-fill ${r.summary.oiliness.warn ? 'warn' : ''}" style="width:${r.summary.oiliness.pct}%"></div></div>
        </div>
        <div class="metric">
          <div class="label">Kemerahan Terlihat</div>
          <div class="value">${r.summary.redness.label}</div>
          <div class="sub">${r.summary.redness.value}</div>
          <div class="progress-track"><div class="progress-fill ${r.summary.redness.warn ? 'warn' : ''}" style="width:${r.summary.redness.pct}%"></div></div>
        </div>
        <div class="metric">
          <div class="label">Noda / Bintik</div>
          <div class="value">${r.summary.spots.label}</div>
          <div class="sub">${r.summary.spots.value}</div>
          <div class="progress-track"><div class="progress-fill ${r.summary.spots.warn ? 'warn' : ''}" style="width:${r.summary.spots.pct}%"></div></div>
        </div>
        <div class="metric">
          <div class="label">Tekstur Kulit</div>
          <div class="value">${r.summary.texture.label}</div>
          <div class="sub">${r.summary.texture.value}</div>
          <div class="progress-track"><div class="progress-fill ${r.summary.texture.warn ? 'warn' : ''}" style="width:${r.summary.texture.pct}%"></div></div>
        </div>
      </div>

      <h3>B. Analisis 6 Area Wajah</h3>
      <div class="zone-list">${zoneHtml}</div>

      <h3>C. Informasi Kesehatan Umum &amp; Rekomendasi</h3>
      <div class="info-block">
        <strong>Faktor umum yang memengaruhi tampilan kulit:</strong>
        <ul>
          <li>Pencahayaan ruangan &amp; sudut kamera dapat memengaruhi pembacaan warna/kilau kulit.</li>
          <li>Paparan matahari, debu, kurang tidur, dehidrasi, dan perubahan cuaca.</li>
          <li>Penggunaan produk perawatan yang tidak cocok dengan jenis kulit.</li>
        </ul>
        <strong style="display:block;margin-top:8px;">Perawatan sederhana yang disarankan:</strong>
        <ul>
          <li>Bersihkan wajah dengan sabun lembut 2× sehari (pagi &amp; malam).</li>
          <li>Gunakan pelembap ringan sesuai jenis kulit &amp; tabir surya (SPF ≥30) di siang hari.</li>
          <li>Hindari memencet bintik/jerawat dan jaga kebersihan tangan serta sarung bantal.</li>
        </ul>
        <strong style="display:block;margin-top:8px;">Kapan sebaiknya berkonsultasi ke dokter/dermatolog:</strong>
        <ul>
          <li>Kemerahan, ruam, perih, atau gatal tidak membaik lebih dari 1–2 minggu.</li>
          <li>Muncul bintik/luka yang berubah bentuk, warna, ukuran, atau mudah berdarah.</li>
        </ul>
      </div>
    `;
    multiFaceContainer.appendChild(card);
  }

  resultSection.classList.remove('hidden');
  resultSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

// ---------------- Main Analyze Flow ----------------

async function loadImageFromBlob(blob) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Gagal membaca file gambar.'));
    img.src = URL.createObjectURL(blob);
  });
}

btnAnalyze.addEventListener('click', async () => {
  if (!selectedBlob) {
    setStatusMsg('Silakan ambil foto atau unggah gambar terlebih dahulu.', 'warn');
    return;
  }

  setLoading(true);
  setStatusMsg('Memproses gambar dan mendeteksi Face Mesh...', 'ok');
  warningsDiv.innerHTML = '';
  resultSection.classList.add('hidden');
  questionsCard.classList.add('hidden');
  serverResultCard.classList.add('hidden');

  try {
    const img = await loadImageFromBlob(selectedBlob);
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0);
    const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);

    const ready = await initImageLandmarker();
    if (!ready) throw new Error('Model Face Mesh gagal dimuat. Periksa koneksi internet Anda.');

    const res = imageLandmarker.detect(canvas);
    const faces = res.faceLandmarks || [];

    lastCapturedLandmarks = faces.map((f) => f.map((pt) => ({ ...pt })));
    lastCapturedDims = { w: canvas.width, h: canvas.height };
    drawAllFaces(lastCapturedLandmarks, canvas.width, canvas.height, preview);

    if (faces.length === 0) {
      meshStatus.textContent = 'Wajah tidak terdeteksi';
      setStatusMsg('Wajah tidak terdeteksi dengan jelas. Gunakan pencahayaan cukup dan arahkan wajah ke kamera.', 'warn');
      return;
    }

    meshStatus.textContent = `${faces.length} wajah teranalisis`;

    const analyzedFaces = faces.map((lm, idx) => analyzeSingleFace(canvas, imgData, lm, idx));
    const warnings = [];
    analyzedFaces.forEach((f) => {
      if (f.quality.brightness < 55) warnings.push(`Wajah ${f.faceIndex + 1}: pencahayaan terlalu gelap — hasil mungkin kurang akurat.`);
      if (f.quality.brightness > 225) warnings.push(`Wajah ${f.faceIndex + 1}: pencahayaan terlalu terang/silau — kurangi cahaya langsung.`);
      if (f.quality.sharpness < 7) warnings.push(`Wajah ${f.faceIndex + 1}: foto agak buram — pastikan kamera fokus.`);
    });

    warnings.forEach((w) => {
      const el = document.createElement('div');
      el.className = 'warning';
      el.textContent = `⚠️ ${w}`;
      warningsDiv.appendChild(el);
    });

    renderFaceCards(analyzedFaces);
    saveToLocalHistory(analyzedFaces);
    setStatusMsg(`Analisis selesai (${faces.length} wajah terdeteksi di perangkat).`, 'ok');

    // Jika backend HTTPS tersedia & online, coba kirim juga untuk fitur server opsional
    if (backendOnline && getBaseUrl()) {
      await tryBackendAnalyze(selectedBlob);
    }
  } catch (err) {
    setStatusMsg(`Gagal analisis: ${err.message}`, 'err');
  } finally {
    setLoading(false);
  }
});

async function tryBackendAnalyze(blob) {
  try {
    const form = new FormData();
    form.append('file', blob, 'face.jpg');
    form.append('session_id', '');
    const resp = await fetch(`${getBaseUrl()}/analyze/image`, { method: 'POST', body: form });
    if (!resp.ok) return;
    const data = await resp.json();
    if (!data.face_detected) return;
    lastVisualFindings = data.visual_findings || {};
    const questions = data.candidate_questions || [];
    if (questions.length > 0) {
      questionsList.innerHTML = questions
        .map((q, i) => {
          const id = q.id || q.key || `q_${i}`;
          const text = q.question || q.text || String(q);
          return `
            <div class="q-item">
              <span>${text}</span>
              <select data-qid="${id}">
                <option value="false">Tidak</option>
                <option value="true">Ya</option>
              </select>
            </div>`;
        })
        .join('');
      questionsCard.classList.remove('hidden');
    }
  } catch (_) {
    // Abaikan jika backend terputus; hasil lokal sudah ditampilkan.
  }
}

btnDiagnose.addEventListener('click', async () => {
  if (!lastVisualFindings || !backendOnline) return;
  const user_answers = {};
  questionsList.querySelectorAll('select[data-qid]').forEach((sel) => {
    user_answers[sel.dataset.qid] = sel.value === 'true';
  });
  try {
    const resp = await fetch(`${getBaseUrl()}/analyze/diagnose`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ visual_findings: lastVisualFindings, user_answers }),
    });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const data = await resp.json();
    const p = data.primary_diagnosis || {};
    serverResultContent.innerHTML = `
      <p><strong>Catatan Utama:</strong> ${p.condition || '-'}</p>
      <p><strong>Penjelasan:</strong> ${p.explanation || '-'}</p>
      <p><strong>Saran:</strong> ${p.action_plan || '-'}</p>
    `;
    serverResultCard.classList.remove('hidden');
  } catch (err) {
    serverResultContent.textContent = `Gagal terhubung ke server: ${err.message}`;
    serverResultCard.classList.remove('hidden');
  }
});

// ---------------- Service Worker ----------------

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}

// ---------------- PWA Install Button (Tanpa Banner) ----------------

const btnInstallPwa = document.getElementById('btnInstallPwa');
let deferredPrompt = null;
const isStandalone = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;

window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferredPrompt = e;
  if (!isStandalone && btnInstallPwa) {
    btnInstallPwa.classList.remove('hidden');
  }
});

if (btnInstallPwa) {
  btnInstallPwa.addEventListener('click', async () => {
    if (!deferredPrompt) return;
    deferredPrompt.prompt();
    const choice = await deferredPrompt.userChoice;
    deferredPrompt = null;
    if (choice.outcome === 'accepted') {
      btnInstallPwa.classList.add('hidden');
    }
  });
}

window.addEventListener('appinstalled', () => {
  if (btnInstallPwa) btnInstallPwa.classList.add('hidden');
  deferredPrompt = null;
});

// ---------------- Riwayat Analisis Lokal ----------------

const HISTORY_KEY = 'facialhealth_local_history';
const historyListEl = document.getElementById('historyList');
const btnClearHistory = document.getElementById('btnClearHistory');

function loadLocalHistory() {
  try {
    return JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]');
  } catch (_) {
    return [];
  }
}

function saveToLocalHistory(analyzedFaces) {
  const list = loadLocalHistory();
  const entry = {
    time: new Date().toLocaleString('id-ID'),
    count: analyzedFaces.length,
    summary: analyzedFaces.map((f) => ({
      face: f.faceIndex + 1,
      oiliness: f.summary.oiliness.label,
      redness: f.summary.redness.label,
      texture: f.summary.texture.label,
    })),
  };
  list.unshift(entry);
  localStorage.setItem(HISTORY_KEY, JSON.stringify(list.slice(0, 20)));
  renderLocalHistory();
}

function renderLocalHistory() {
  const list = loadLocalHistory();
  if (!list.length) {
    historyListEl.innerHTML = '<p class="muted">Belum ada riwayat analisis tersimpan.</p>';
    return;
  }
  historyListEl.innerHTML = list
    .map((item) => {
      const details = item.summary
        .map((s) => `Wajah ${s.face}: ${s.oiliness} • ${s.redness} • ${s.texture}`)
        .join('<br/>');
      return `
        <div class="history-item">
          <div class="history-top">
            <span>${item.count} wajah teranalisis</span>
            <span class="history-time">${item.time}</span>
          </div>
          <div class="muted">${details}</div>
        </div>`;
    })
    .join('');
}

btnClearHistory.addEventListener('click', () => {
  localStorage.removeItem(HISTORY_KEY);
  renderLocalHistory();
});

// ---------------- Dark / Light Mode ----------------

const THEME_KEY = 'facialhealth_theme';
const btnTheme = document.getElementById('btnTheme');

function applyTheme(mode) {
  const isDark = mode === 'dark';
  document.body.classList.toggle('dark', isDark);
  if (btnTheme) btnTheme.textContent = isDark ? 'Terang' : 'Gelap';
}

applyTheme(localStorage.getItem(THEME_KEY) || 'light');
if (btnTheme) {
  btnTheme.addEventListener('click', () => {
    const next = document.body.classList.contains('dark') ? 'light' : 'dark';
    localStorage.setItem(THEME_KEY, next);
    applyTheme(next);
  });
}

// ---------------- Print / Save PDF Report ----------------

const btnPrintReport = document.getElementById('btnPrintReport');
if (btnPrintReport) {
  btnPrintReport.addEventListener('click', () => window.print());
}

// ---------------- Before / After Comparison ----------------

const compareBox = document.getElementById('compareBox');
const selBefore = document.getElementById('selBefore');
const selAfter = document.getElementById('selAfter');
const compareResult = document.getElementById('compareResult');

function updateCompareUI() {
  const list = loadLocalHistory();
  if (!compareBox || list.length < 2) {
    if (compareBox) compareBox.classList.add('hidden');
    return;
  }
  compareBox.classList.remove('hidden');
  const opts = list.map((item, i) => `<option value="${i}">#${i + 1} — ${item.time}</option>`).join('');
  selBefore.innerHTML = opts;
  selAfter.innerHTML = opts;
  selBefore.value = '1';
  selAfter.value = '0';
  renderCompareResult();
}

function renderCompareResult() {
  const list = loadLocalHistory();
  const b = list[Number(selBefore.value)];
  const a = list[Number(selAfter.value)];
  if (!b || !a) return;
  const bf = b.summary?.[0];
  const af = a.summary?.[0];
  compareResult.innerHTML = `
    <div class="compare-col">
      <strong>Before</strong><br/>
      <span class="history-time">${b.time}</span><br/>
      ${bf ? `${bf.oiliness}<br/>${bf.redness}<br/>${bf.texture}` : '-'}
    </div>
    <div class="compare-col">
      <strong>After</strong><br/>
      <span class="history-time">${a.time}</span><br/>
      ${af ? `${af.oiliness}<br/>${af.redness}<br/>${af.texture}` : '-'}
    </div>
  `;
}

if (selBefore && selAfter) {
  selBefore.addEventListener('change', renderCompareResult);
  selAfter.addEventListener('change', renderCompareResult);
}

// Wrap renderLocalHistory to also refresh compare UI
const _origRenderLocalHistory = renderLocalHistory;
renderLocalHistory = function () {
  _origRenderLocalHistory();
  updateCompareUI();
};

// ---------------- Skincare Routine Checklist ----------------

const ROUTINE_KEY = 'facialhealth_routine_v1';
const MORNING_STEPS = ['Cuci muka lembut', 'Toner / hidrasi', 'Pelembap ringan', 'Sunscreen SPF ≥30'];
const NIGHT_STEPS = ['Bersihkan wajah (double cleanse)', 'Sabun muka lembut', 'Serum / perawatan', 'Pelembap malam'];

function getTodayKey() {
  return new Date().toISOString().slice(0, 10);
}

function loadRoutineState() {
  try {
    const raw = JSON.parse(localStorage.getItem(ROUTINE_KEY) || '{}');
    if (raw.date !== getTodayKey()) return { date: getTodayKey(), checks: {} };
    return raw;
  } catch (_) {
    return { date: getTodayKey(), checks: {} };
  }
}

function saveRoutineState(state) {
  localStorage.setItem(ROUTINE_KEY, JSON.stringify(state));
}

function renderRoutineList(containerId, prefix, steps, state) {
  const el = document.getElementById(containerId);
  if (!el) return;
  el.innerHTML = steps
    .map((label, idx) => {
      const id = `${prefix}_${idx}`;
      const checked = !!state.checks[id];
      return `
        <label class="routine-item ${checked ? 'done' : ''}">
          <input type="checkbox" data-rid="${id}" ${checked ? 'checked' : ''} />
          <span>${label}</span>
        </label>`;
    })
    .join('');

  el.querySelectorAll('input[data-rid]').forEach((cb) => {
    cb.addEventListener('change', () => {
      const st = loadRoutineState();
      st.checks[cb.dataset.rid] = cb.checked;
      saveRoutineState(st);
      cb.closest('.routine-item').classList.toggle('done', cb.checked);
    });
  });
}

function renderRoutine() {
  const state = loadRoutineState();
  renderRoutineList('routineMorning', 'am', MORNING_STEPS, state);
  renderRoutineList('routineNight', 'pm', NIGHT_STEPS, state);
}

const btnResetRoutine = document.getElementById('btnResetRoutine');
if (btnResetRoutine) {
  btnResetRoutine.addEventListener('click', () => {
    saveRoutineState({ date: getTodayKey(), checks: {} });
    renderRoutine();
  });
}

renderRoutine();
renderLocalHistory();
checkHealth(false);

// ---------------- Tab Navigation ----------------

const tabButtons = document.querySelectorAll('.tab-btn');
const tabPanels = document.querySelectorAll('.tab-panel');

function activateTab(tabName) {
  tabButtons.forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === tabName);
  });
  tabPanels.forEach((panel) => {
    const isMatch = panel.dataset.panel === tabName;
    if (panel.id === 'resultSection') {
      // Tetap sembunyikan resultSection jika belum ada hasil analisis
      if (!isMatch) panel.classList.add('hidden');
      else if (multiFaceContainer.children.length > 0) panel.classList.remove('hidden');
    } else {
      panel.classList.toggle('hidden', !isMatch);
    }
  });
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

tabButtons.forEach((btn) => {
  btn.addEventListener('click', () => activateTab(btn.dataset.tab));
});
