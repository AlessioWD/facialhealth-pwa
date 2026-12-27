const STORAGE_KEY = 'facialhealth_api_url';
const DEFAULT_URL = 'http://localhost:8080';

const apiUrlInput = document.getElementById('apiUrl');
const btnCheck = document.getElementById('btnCheck');
const connStatus = document.getElementById('connStatus');
const settingsMsg = document.getElementById('settingsMsg');

const video = document.getElementById('video');
const preview = document.getElementById('preview');
const overlay = document.getElementById('overlay');
const scanLine = document.getElementById('scanLine');
const meshStatus = document.getElementById('meshStatus');
const canvas = document.getElementById('canvas');
const btnStartCam = document.getElementById('btnStartCam');
const btnSnap = document.getElementById('btnSnap');
const fileInput = document.getElementById('fileInput');
const btnAnalyze = document.getElementById('btnAnalyze');
const analyzeMsg = document.getElementById('analyzeMsg');
const warningsDiv = document.getElementById('warnings');

const findingsCard = document.getElementById('findingsCard');
const findingsGrid = document.getElementById('findingsGrid');
const questionsCard = document.getElementById('questionsCard');
const questionsList = document.getElementById('questionsList');
const btnDiagnose = document.getElementById('btnDiagnose');
const resultCard = document.getElementById('resultCard');
const resultContent = document.getElementById('resultContent');

let selectedBlob = null;
let stream = null;
let lastVisualFindings = null;
let lastQuestions = [];
let faceLandmarker = null;
let drawingUtils = null;
let visionModule = null;
let meshLoopId = null;

async function initFaceMesh() {
  if (faceLandmarker) return true;
  meshStatus.classList.remove('hidden');
  meshStatus.textContent = 'Memuat model Face Mesh...';
  try {
    visionModule = await import('https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14');
    const { FaceLandmarker, FilesetResolver, DrawingUtils } = visionModule;
    const vision = await FilesetResolver.forVisionTasks(
      'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm'
    );
    faceLandmarker = await FaceLandmarker.createFromOptions(vision, {
      baseOptions: {
        modelAssetPath:
          'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task',
        delegate: 'GPU',
      },
      outputFaceBlendshapes: false,
      runningMode: 'VIDEO',
      numFaces: 1,
    });
    drawingUtils = new DrawingUtils(overlay.getContext('2d'));
    meshStatus.textContent = 'Face Mesh siap';
    return true;
  } catch (err) {
    meshStatus.textContent = `Face Mesh gagal dimuat: ${err.message}`;
    return false;
  }
}

function drawLandmarks(landmarks, w, h) {
  overlay.width = w;
  overlay.height = h;
  const ctx = overlay.getContext('2d');
  ctx.clearRect(0, 0, w, h);
  if (!landmarks || !landmarks.length || !drawingUtils || !visionModule) return;
  const { FaceLandmarker } = visionModule;
  for (const face of landmarks) {
    drawingUtils.drawConnectors(face, FaceLandmarker.FACE_LANDMARKS_TESSELATION, {
      color: 'rgba(14, 165, 233, 0.35)',
      lineWidth: 0.7,
    });
    drawingUtils.drawConnectors(face, FaceLandmarker.FACE_LANDMARKS_FACE_OVAL, {
      color: '#38bdf8',
      lineWidth: 1.8,
    });
    drawingUtils.drawConnectors(face, FaceLandmarker.FACE_LANDMARKS_RIGHT_EYE, {
      color: '#4ade80',
      lineWidth: 1.4,
    });
    drawingUtils.drawConnectors(face, FaceLandmarker.FACE_LANDMARKS_LEFT_EYE, {
      color: '#4ade80',
      lineWidth: 1.4,
    });
    drawingUtils.drawConnectors(face, FaceLandmarker.FACE_LANDMARKS_LIPS, {
      color: '#f472b6',
      lineWidth: 1.4,
    });
  }
}

function stopMeshLoop() {
  if (meshLoopId) {
    cancelAnimationFrame(meshLoopId);
    meshLoopId = null;
  }
  scanLine.classList.add('hidden');
}

function startMeshLoop() {
  stopMeshLoop();
  scanLine.classList.remove('hidden');
  let lastVideoTime = -1;

  const tick = () => {
    if (!stream || video.paused || video.ended) return;
    if (faceLandmarker && video.currentTime !== lastVideoTime && video.videoWidth > 0) {
      lastVideoTime = video.currentTime;
      const res = faceLandmarker.detectForVideo(video, performance.now());
      drawLandmarks(res.faceLandmarks, video.videoWidth, video.videoHeight);
      if (res.faceLandmarks && res.faceLandmarks.length > 0) {
        meshStatus.textContent = 'Wajah terdeteksi (Face Mesh aktif)';
      } else {
        meshStatus.textContent = 'Arahkan wajah ke kamera...';
      }
    }
    meshLoopId = requestAnimationFrame(tick);
  };
  tick();
}

function normalizeUrl(url) {
  return (url || DEFAULT_URL).trim().replace(/\/+$/, '');
}

function getBaseUrl() {
  return normalizeUrl(localStorage.getItem(STORAGE_KEY) || DEFAULT_URL);
}

apiUrlInput.value = getBaseUrl();

async function checkHealth() {
  const url = normalizeUrl(apiUrlInput.value);
  localStorage.setItem(STORAGE_KEY, url);
  apiUrlInput.value = url;
  settingsMsg.textContent = 'Menguji koneksi...';

  try {
    if (location.protocol === 'https:' && url.startsWith('http://') && !url.includes('localhost') && !url.includes('127.0.0.1')) {
      throw new Error('Halaman HTTPS tidak bisa memanggil API HTTP biasa (Mixed Content). Gunakan URL HTTPS dari Hugging Face Spaces atau Cloudflare Tunnel.');
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const resp = await fetch(`${url}/health`, { signal: controller.signal });
    clearTimeout(timer);
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    connStatus.textContent = 'Terhubung';
    connStatus.className = 'badge badge-online';
    settingsMsg.textContent = `Berhasil terhubung ke ${url}`;
  } catch (err) {
    connStatus.textContent = 'Offline';
    connStatus.className = 'badge badge-offline';
    const isLocalDefault = url.includes('localhost') || url.includes('127.0.0.1');
    settingsMsg.textContent = isLocalDefault && location.protocol === 'https:'
      ? 'Server backend lokal belum terhubung. Masukkan URL HTTPS backend (Hugging Face Spaces / Cloudflare Tunnel) di kolom atas.'
      : `Gagal terhubung: ${err.message}`;
  }
}

btnCheck.addEventListener('click', checkHealth);

btnStartCam.addEventListener('click', async () => {
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user' } });
    video.srcObject = stream;
    video.classList.remove('hidden');
    preview.classList.add('hidden');
    btnSnap.classList.remove('hidden');
    await initFaceMesh();
    startMeshLoop();
  } catch (err) {
    analyzeMsg.textContent = `Kamera tidak tersedia: ${err.message}`;
  }
});

btnSnap.addEventListener('click', () => {
  if (!video.videoWidth) return;
  stopMeshLoop();
  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
  canvas.getContext('2d').drawImage(video, 0, 0);
  canvas.toBlob((blob) => {
    selectedBlob = blob;
    preview.src = URL.createObjectURL(blob);
    preview.classList.remove('hidden');
    video.classList.add('hidden');
    btnSnap.classList.add('hidden');
    if (stream) {
      stream.getTracks().forEach((t) => t.stop());
      stream = null;
    }
    btnAnalyze.disabled = false;
  }, 'image/jpeg', 0.9);
});

fileInput.addEventListener('change', (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  selectedBlob = file;
  preview.src = URL.createObjectURL(file);
  preview.classList.remove('hidden');
  video.classList.add('hidden');
  btnAnalyze.disabled = false;
});

btnAnalyze.addEventListener('click', async () => {
  if (!selectedBlob) return;
  btnAnalyze.disabled = true;
  analyzeMsg.textContent = 'Menganalisis wajah...';
  warningsDiv.innerHTML = '';
  findingsCard.classList.add('hidden');
  questionsCard.classList.add('hidden');
  resultCard.classList.add('hidden');

  try {
    const form = new FormData();
    form.append('file', selectedBlob, 'face.jpg');
    form.append('session_id', '');

    const resp = await fetch(`${getBaseUrl()}/analyze/image`, {
      method: 'POST',
      body: form,
    });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const data = await resp.json();

    if (!data.face_detected) {
      analyzeMsg.textContent = data.message || 'Wajah tidak terdeteksi.';
      return;
    }

    lastVisualFindings = data.visual_findings || {};
    lastQuestions = data.candidate_questions || [];
    analyzeMsg.textContent = 'Analisis selesai.';

    (data.warnings || []).forEach((w) => {
      const el = document.createElement('div');
      el.className = 'warning';
      el.textContent = w;
      warningsDiv.appendChild(el);
    });

    renderFindings(lastVisualFindings);
    renderQuestions(lastQuestions);
  } catch (err) {
    analyzeMsg.textContent = `Gagal analisis: ${err.message}`;
  } finally {
    btnAnalyze.disabled = false;
  }
});

function renderFindings(v) {
  const items = [
    ['Simetri', v.symmetry?.score ?? v.symmetry?.status ?? '-'],
    ['Jaundice', v.jaundice?.score ?? v.jaundice?.status ?? '-'],
    ['Pallor', v.pallor?.score ?? v.pallor?.status ?? '-'],
    ['Kelelahan', v.fatigue?.score ?? v.fatigue?.status ?? '-'],
    ['rPPG BPM', v.rppg?.bpm ?? 'Butuh multi-frame'],
    ['Kecerahan', v.calibration?.brightness != null ? Number(v.calibration.brightness).toFixed(1) : '-'],
  ];
  findingsGrid.innerHTML = items
    .map(
      ([label, val]) =>
        `<div class="metric"><div class="label">${label}</div><div class="value">${val}</div></div>`
    )
    .join('');
  findingsCard.classList.remove('hidden');
}

function renderQuestions(questions) {
  if (!questions.length) {
    questionsCard.classList.add('hidden');
    return;
  }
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

btnDiagnose.addEventListener('click', async () => {
  if (!lastVisualFindings) return;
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
    resultContent.innerHTML = `
      <p><strong>Kondisi Utama:</strong> ${p.condition || '-'}</p>
      <p><strong>Urgensi:</strong> ${p.urgency || '-'}</p>
      <p><strong>Penjelasan:</strong> ${p.explanation || '-'}</p>
      <p><strong>Saran Tindakan:</strong> ${p.action_plan || '-'}</p>
    `;
    resultCard.classList.remove('hidden');
  } catch (err) {
    resultContent.textContent = `Gagal memproses diagnosa: ${err.message}`;
    resultCard.classList.remove('hidden');
  }
});

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}

checkHealth();
