(() => {
  "use strict";

  const DEFAULT_API = "https://qorvex-api-airb.onrender.com";
  const API_KEY = "qorvex_api_url";
  const CLIENT_KEY = "qorvex_client_id";
  const HISTORY_KEY = "qorvex_history_v1";

  const state = {
    apiUrl: DEFAULT_API,
    clientId: null,
    currentFile: null,
    previewUrl: null,
    encoders: { h264: { available: false }, h265: { available: false } },
    maxUploadMb: 100,
    activeJobId: null,
    pollingTimer: null,
    jobHistory: [],
    detectFpsBusy: false,
  };

  const $ = (id) => document.getElementById(id);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  function loadSettings() {
    state.apiUrl = localStorage.getItem(API_KEY) || DEFAULT_API;
    let cid = localStorage.getItem(CLIENT_KEY);
    if (!cid) {
      cid = (crypto && crypto.randomUUID)
        ? crypto.randomUUID()
        : "c-" + Math.random().toString(36).slice(2) + Date.now().toString(36);
      localStorage.setItem(CLIENT_KEY, cid);
    }
    state.clientId = cid;
    try {
      state.jobHistory = JSON.parse(localStorage.getItem(HISTORY_KEY) || "[]");
      if (!Array.isArray(state.jobHistory)) state.jobHistory = [];
    } catch { state.jobHistory = []; }
  }

  function saveHistory() {
    try {
      localStorage.setItem(HISTORY_KEY, JSON.stringify(state.jobHistory.slice(0, 100)));
    } catch (e) { /* quota exceeded — ignore */ }
  }

  async function fetchWithTimeout(url, options = {}, timeoutMs = 15000) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await fetch(url, { ...options, signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }
  }

  async function api(path, options = {}, timeoutMs = 15000) {
    const headers = { ...(options.headers || {}), "X-Client-ID": state.clientId };
    return fetchWithTimeout(state.apiUrl + path, { ...options, headers }, timeoutMs);
  }

  function formatBytes(bytes) {
    if (bytes == null || isNaN(bytes)) return "—";
    if (bytes < 1024) return bytes + " B";
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + " KB";
    if (bytes < 1024 * 1024 * 1024) return (bytes / (1024 * 1024)).toFixed(2) + " MB";
    return (bytes / (1024 * 1024 * 1024)).toFixed(2) + " GB";
  }

  function formatTime(seconds) {
    if (seconds == null || isNaN(seconds) || !isFinite(seconds)) return "0:00";
    const s = Math.max(0, Math.floor(seconds));
    const m = Math.floor(s / 60);
    const r = s % 60;
    return m + ":" + String(r).padStart(2, "0");
  }

  function formatDate(ts) {
    if (!ts) return "—";
    try { return new Date(ts * 1000).toLocaleString(); }
    catch { return "—"; }
  }

  function shortStatus(status) {
    return ({ queued: "Queued", processing: "Processing", completed: "Completed",
              failed: "Failed", cancelled: "Cancelled" })[status] || status;
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, c => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    }[c]));
  }

  function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

  // ---------- Tabs ----------
  function setupTabs() {
    $$(".nav-tab").forEach(tab => {
      tab.addEventListener("click", () => {
        const target = tab.dataset.tab;
        $$(".nav-tab").forEach(t => t.classList.toggle("active", t === tab));
        $$(".tab-panel").forEach(p => p.classList.toggle("active", p.dataset.tab === target));
      });
    });
  }

  // ---------- Health ----------
  async function checkHealth(retries = 3) {
    setStatus("checking", "Checking…");
    for (let i = 0; i < retries; i++) {
      try {
        const r = await api("/api/health", {}, 15000);
        if (r.ok) {
          const data = await r.json();
          applyHealth(data);
          return data;
        }
      } catch (e) { /* retry */ }
      if (i < retries - 1) await sleep(1500 * (i + 1));
    }
    setStatus("offline", "Offline");
    return null;
  }

  function applyHealth(data) {
    const pill = $("statusPill");
    const healthy = data.status === "healthy";
    const reasons = [];
    if (!data.ffmpeg_available) reasons.push("FFmpeg missing");
    if (!data.ffprobe_available) reasons.push("FFprobe missing");
    const reasonText = reasons.length ? reasons.join(", ") : "";

    if (healthy) {
      setStatus("healthy", "Online");
      pill.title = "Backend healthy";
    } else {
      setStatus("degraded", "Degraded");
      pill.title = reasonText || "Backend degraded";
    }

    state.encoders = data.encoders || state.encoders;
    state.maxUploadMb = data.max_upload_mb || 100;

    const codecSel = $("codec");
    const h265Opt = codecSel.querySelector('option[value="h265"]');
    if (h265Opt) {
      if (state.encoders.h265 && state.encoders.h265.available) {
        h265Opt.disabled = false;
        h265Opt.textContent = "H.265";
      } else {
        h265Opt.disabled = true;
        h265Opt.textContent = "H.265 (unavailable)";
      }
    }
    const h264Opt = codecSel.querySelector('option[value="h264"]');
    if (h264Opt && state.encoders.h264 && !state.encoders.h264.available) {
      h264Opt.disabled = true;
      h264Opt.textContent = "H.264 (unavailable)";
    }

    $("sysStatus").textContent = healthy ? "Healthy" : ("Degraded" + (reasonText ? " — " + reasonText : ""));
    $("sysFfmpeg").textContent = data.ffmpeg_available ? "Ready" : "Missing";
    if ($("sysFfprobe")) $("sysFfprobe").textContent = data.ffprobe_available ? "Ready" : "Missing";
    $("sysH264").textContent = (state.encoders.h264 && state.encoders.h264.available) ? "Available" : "Unavailable";
    $("sysH265").textContent = (state.encoders.h265 && state.encoders.h265.available) ? "Available" : "Unavailable";
    $("sysMaxUpload").textContent = state.maxUploadMb + " MB";
    if ($("sysQueue")) $("sysQueue").textContent = data.queue ? String(data.queue.max_concurrent) : "—";
    $("aboutBackend").textContent = state.apiUrl;
  }

  function setStatus(kind, text) {
    const pill = $("statusPill");
    pill.dataset.state = kind;
    $("statusText").textContent = text;
  }

  // ---------- Preview ----------
  function setupPreview() {
    const input = $("fileInput");
    const uploadBtn = $("uploadBtn");
    const clearBtn = $("clearBtn");

    uploadBtn.addEventListener("click", () => input.click());
    input.addEventListener("change", () => {
      const file = input.files && input.files[0];
      if (file) loadVideo(file);
    });
    clearBtn.addEventListener("click", clearVideo);

    const video = $("preview");
    const playBtn = $("playBtn");
    const seekBar = $("seekBar");
    const timeDisplay = $("timeDisplay");
    const muteBtn = $("muteBtn");
    const volumeSlider = $("volumeSlider");
    const fullscreenBtn = $("fullscreenBtn");

    playBtn.addEventListener("click", () => {
      if (video.paused) video.play().catch(() => {});
      else video.pause();
    });

    video.addEventListener("play", () => {
      $("iconPlay").hidden = true;
      $("iconPause").hidden = false;
      playBtn.setAttribute("aria-label", "Pause");
    });
    video.addEventListener("pause", () => {
      $("iconPlay").hidden = false;
      $("iconPause").hidden = true;
      playBtn.setAttribute("aria-label", "Play");
    });

    video.addEventListener("timeupdate", () => {
      if (!video.duration || !isFinite(video.duration)) return;
      const pct = (video.currentTime / video.duration) * 1000;
      if (!seekBar.matches(":active")) seekBar.value = String(pct);
      timeDisplay.textContent = formatTime(video.currentTime) + " / " + formatTime(video.duration);
    });

    seekBar.addEventListener("input", () => {
      if (!video.duration || !isFinite(video.duration)) return;
      video.currentTime = (parseFloat(seekBar.value) / 1000) * video.duration;
    });

    function updateMuteIcon() {
      const muted = video.muted || video.volume === 0;
      $("iconVol").hidden = muted;
      $("iconMute").hidden = !muted;
      muteBtn.setAttribute("aria-label", muted ? "Unmute" : "Mute");
    }

    muteBtn.addEventListener("click", () => {
      video.muted = !video.muted;
      updateMuteIcon();
    });

    volumeSlider.addEventListener("input", () => {
      video.volume = parseFloat(volumeSlider.value) / 100;
      if (video.volume > 0) video.muted = false;
      updateMuteIcon();
    });

    fullscreenBtn.addEventListener("click", () => {
      const wrapper = $("previewWrapper");
      if (document.fullscreenElement) document.exitFullscreen();
      else if (wrapper.requestFullscreen) wrapper.requestFullscreen().catch(() => {});
      else if (wrapper.webkitRequestFullscreen) wrapper.webkitRequestFullscreen();
    });

    updateMuteIcon();
  }

  function loadVideo(file) {
    const okExt = [".mp4", ".mov", ".mkv", ".webm", ".m4v", ".avi"];
    const name = (file.name || "").toLowerCase();
    const hasValidExt = okExt.some(ext => name.endsWith(ext));
    if (!hasValidExt && !file.type.startsWith("video/")) {
      alert("Unsupported file type. Please select a video file.");
      return;
    }
    if (file.size > state.maxUploadMb * 1024 * 1024) {
      alert(`File exceeds ${state.maxUploadMb} MB limit.`);
      return;
    }
    if (state.previewUrl) URL.revokeObjectURL(state.previewUrl);
    state.currentFile = file;
    state.previewUrl = URL.createObjectURL(file);

    const video = $("preview");
    video.src = state.previewUrl;
    video.load();

    $("previewPlaceholder").hidden = true;
    $("previewControls").hidden = false;
    $("clearBtn").hidden = false;

    video.addEventListener("loadedmetadata", onVideoMeta, { once: true });
    video.addEventListener("error", () => {
      alert("Unable to load this video in the browser preview. It may still be processable on the server.");
    }, { once: true });
  }

  function onVideoMeta() {
    const video = $("preview");
    const file = state.currentFile;
    if (!file) return;

    renderSourceInfo({
      name: file.name,
      size: file.size,
      type: file.type || "unknown",
      width: video.videoWidth || null,
      height: video.videoHeight || null,
      duration: video.duration && isFinite(video.duration) ? video.duration : null,
      fps: null,
    });

    if (!state.detectFpsBusy && video.videoWidth > 0) {
      state.detectFpsBusy = true;
      detectFPS(video).then(fps => {
        state.detectFpsBusy = false;
        if (fps && state.currentFile) {
          renderSourceInfo({
            name: file.name,
            size: file.size,
            type: file.type || "unknown",
            width: video.videoWidth || null,
            height: video.videoHeight || null,
            duration: video.duration && isFinite(video.duration) ? video.duration : null,
            fps: fps,
          });
        }
      }).catch(() => { state.detectFpsBusy = false; });
    }
  }

  async function detectFPS(video) {
    if (!("requestVideoFrameCallback" in video)) return null;
    if (!video.src) return null;

    return new Promise((resolve) => {
      const originalTime = video.currentTime;
      const originalMuted = video.muted;

      video.muted = true;
      let frameCount = 0;
      let startTime = null;
      const maxMs = 800;

      const finish = (fps) => {
        try {
          video.pause();
          video.muted = originalMuted;
          video.currentTime = originalTime;
        } catch (e) {}
        resolve(fps);
      };

      const onFrame = (now) => {
        if (startTime === null) {
          startTime = now;
          frameCount = 1;
        } else {
          frameCount++;
        }
        const elapsed = now - startTime;
        if (elapsed >= maxMs || video.ended) {
          const fps = frameCount / (elapsed / 1000);
          const common = [24, 25, 30, 50, 60];
          const closest = common.reduce((a, b) => Math.abs(b - fps) < Math.abs(a - fps) ? b : a);
          finish(Math.abs(closest - fps) < 3 ? closest : null);
          return;
        }
        video.requestVideoFrameCallback(onFrame);
      };

      try {
        const p = video.play();
        if (p && p.then) {
          p.then(() => video.requestVideoFrameCallback(onFrame)).catch(() => finish(null));
        } else {
          video.requestVideoFrameCallback(onFrame);
        }
      } catch (e) {
        finish(null);
      }
    });
  }

  function renderSourceInfo(info) {
    const container = $("sourceInfo");
    const items = [
      ["File", info.name],
      ["Size", formatBytes(info.size)],
      ["Type", info.type || "unknown"],
      ["Resolution", info.width && info.height ? `${info.width} × ${info.height}` : "—"],
      ["Duration", info.duration ? formatTime(info.duration) : "—"],
      ["Frame Rate", info.fps ? `${info.fps} fps` : "Not detected"],
    ];
    container.innerHTML = items.map(([k, v]) =>
      `<div class="info-item"><span class="label">${escapeHtml(k)}</span><span class="value">${escapeHtml(String(v))}</span></div>`
    ).join("");
    container.hidden = false;
  }

  function clearVideo() {
    const video = $("preview");
    video.pause();
    video.removeAttribute("src");
    video.load();
    if (state.previewUrl) URL.revokeObjectURL(state.previewUrl);
    state.previewUrl = null;
    state.currentFile = null;
    $("fileInput").value = "";
    $("previewPlaceholder").hidden = false;
    $("previewControls").hidden = true;
    $("clearBtn").hidden = true;
    $("sourceInfo").hidden = true;
    $("timeDisplay").textContent = "0:00 / 0:00";
    $("seekBar").value = "0";
    $("iconPlay").hidden = false;
    $("iconPause").hidden = true;
  }

  // ---------- Adjustments ----------
  function setupAdjustments() {
    const map = [
      ["brightness", "brightnessVal"],
      ["contrast", "contrastVal"],
      ["saturation", "saturationVal"],
      ["sharpen", "sharpenVal"],
    ];
    map.forEach(([id, valId]) => {
      const el = $(id);
      const out = $(valId);
      el.addEventListener("input", () => { out.textContent = el.value; });
    });
  }

  // ---------- Submit ----------
  function setupSubmit() {
    $("submitBtn").addEventListener("click", submitJob);
    $("cancelBtn").addEventListener("click", cancelJob);
  }

  async function submitJob() {
    if (!state.currentFile) {
      alert("Select a video first (Studio tab).");
      return;
    }

    const videoBitrate = $("videoBitrate").value.trim();
    if (videoBitrate && (isNaN(+videoBitrate) || +videoBitrate < 500 || +videoBitrate > 100000)) {
      alert("Video bitrate must be 500–100000 kbps or empty.");
      return;
    }
    const audioBitrate = $("audioBitrate").value.trim();
    if (audioBitrate && (isNaN(+audioBitrate) || +audioBitrate < 32 || +audioBitrate > 512)) {
      alert("Audio bitrate must be 32–512 kbps.");
      return;
    }

    const submitBtn = $("submitBtn");
    submitBtn.disabled = true;
    submitBtn.textContent = "Uploading…";

    const fd = new FormData();
    fd.append("file", state.currentFile, state.currentFile.name);
    fd.append("resolution", $("resolution").value);
    fd.append("fps", $("fps").value);
    fd.append("brightness", $("brightness").value);
    fd.append("contrast", $("contrast").value);
    fd.append("saturation", $("saturation").value);
    fd.append("sharpen", $("sharpen").value);
    fd.append("codec", $("codec").value);
    fd.append("quality", $("quality").value);
    fd.append("video_bitrate", videoBitrate);
    fd.append("audio_mode", $("audioMode").value);
    fd.append("audio_bitrate", audioBitrate);
    fd.append("preserve_aspect", $("preserveAspect").checked ? "true" : "false");
    fd.append("output_filename", $("outputFilename").value.trim());

    try {
      const res = await api("/api/jobs", { method: "POST", body: fd }, 90000);
      if (!res.ok) {
        let detail = "Request failed";
        try { const j = await res.json(); detail = j.detail || j.error || detail; } catch (e) {}
        throw new Error(detail);
      }
      const job = await res.json();
      state.activeJobId = job.id;
      showProcessingPanel(job);
      startPolling(job.id);
    } catch (err) {
      const message = err.name === "AbortError"
        ? "Request timed out. The backend may be waking up. Try again."
        : (err.message || "Failed to submit job.");
      showJobError(message);
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = "Start Processing";
    }
  }

  function showProcessingPanel(job) {
    $("processingPanel").hidden = false;
    $("jobError").hidden = true;
    $("downloadLink").hidden = true;
    $("cancelBtn").hidden = false;
    updateProcessingUI(job);
  }

  function updateProcessingUI(job) {
    $("jobStatusText").textContent = shortStatus(job.status);
    const percent = job.progress && job.progress.percent != null ? job.progress.percent : null;
    $("jobPercent").textContent = percent != null ? percent.toFixed(1) + "%" : "—";
    $("progressFill").style.width = (percent != null ? percent : 0) + "%";

    const elapsed = job.progress && job.progress.elapsed_seconds;
    $("elapsedTime").textContent = elapsed != null ? formatTime(elapsed) : "0:00";

    const eta = job.progress && job.progress.eta_seconds;
    $("etaText").textContent = eta != null ? "ETA: " + formatTime(eta) : "";

    const speed = job.progress && job.progress.speed;
    $("speedText").textContent = speed ? speed.toFixed(2) + "×" : "";

    const size = job.output_size;
    $("outputSizeText").textContent = size ? formatBytes(size) : "";

    if (job.status === "completed" && job.download_available) {
      $("cancelBtn").hidden = true;
      $("downloadLink").hidden = false;
      $("downloadLink").href = state.apiUrl + "/api/jobs/" + job.id + "/download";
      $("downloadLink").setAttribute("download", job.output_filename || ("qorvex-" + job.id + ".mp4"));
    } else if (job.status === "failed") {
      $("cancelBtn").hidden = true;
      showJobError(job.error || "Processing failed.");
    } else if (job.status === "cancelled") {
      $("cancelBtn").hidden = true;
    } else {
      $("cancelBtn").hidden = false;
    }
  }

  function showJobError(message) {
    $("jobError").textContent = message;
    $("jobError").hidden = false;
  }

  function startPolling(jobId) {
    if (state.pollingTimer) clearInterval(state.pollingTimer);
    pollJob(jobId);
    state.pollingTimer = setInterval(() => pollJob(jobId), 800);
  }

  function stopPolling() {
    if (state.pollingTimer) clearInterval(state.pollingTimer);
    state.pollingTimer = null;
  }

  async function pollJob(jobId) {
    try {
      const res = await api(`/api/jobs/${jobId}`, {}, 10000);
      if (!res.ok) throw new Error("Poll failed");
      const job = await res.json();
      updateProcessingUI(job);
      if (job.status === "completed" || job.status === "failed" || job.status === "cancelled") {
        stopPolling();
        addHistoryEntry(job);
      }
    } catch (e) {
      // Silent retry on next interval
    }
  }

  async function cancelJob() {
    if (!state.activeJobId) return;
    const btn = $("cancelBtn");
    btn.disabled = true;
    try {
      await api(`/api/jobs/${state.activeJobId}/cancel`, { method: "POST" }, 10000);
    } catch (e) { /* ignore */ }
    btn.disabled = false;
  }

  // ---------- History ----------
  function addHistoryEntry(job) {
    const entry = {
      id: job.id,
      original_filename: job.original_filename,
      output_filename: job.output_filename,
      resolution: job.options ? job.options.resolution : null,
      fps: job.options ? job.options.fps : null,
      codec: job.options ? job.options.codec : null,
      output_size: job.output_size || null,
      status: job.status,
      created_at: job.created_at,
      completed_at: job.completed_at || null,
      error: job.error || null,
    };
    state.jobHistory = state.jobHistory.filter(j => j.id !== entry.id);
    state.jobHistory.unshift(entry);
    state.jobHistory = state.jobHistory.slice(0, 100);
    saveHistory();
    renderHistory();
  }

  function renderHistory() {
    const container = $("historyList");
    if (!state.jobHistory.length) {
      container.innerHTML = '<div class="history-empty">No jobs yet. Processed videos will appear here.</div>';
      return;
    }
    container.innerHTML = state.jobHistory.map(j => {
      const status = j.status || "queued";
      const downloadVisible = status === "completed";
      return `
        <div class="history-item">
          <div class="history-header">
            <div class="history-title">${escapeHtml(j.output_filename || j.original_filename || "Untitled")}</div>
            <span class="history-badge ${escapeHtml(status)}">${escapeHtml(shortStatus(status))}</span>
          </div>
          <div class="history-meta">
            <span>Src: ${escapeHtml(j.original_filename || "—")}</span>
            <span>Res: ${escapeHtml(j.resolution || "—")}</span>
            <span>FPS: ${escapeHtml(j.fps || "—")}</span>
            <span>Codec: ${escapeHtml((j.codec || "—").toUpperCase())}</span>
            <span>Size: ${escapeHtml(formatBytes(j.output_size))}</span>
            <span>${escapeHtml(formatDate(j.created_at))}</span>
          </div>
          ${j.error ? `<div class="error-box">${escapeHtml(j.error)}</div>` : ""}
          ${downloadVisible ? `
            <div class="history-actions">
              <a class="btn btn-primary" href="${escapeHtml(state.apiUrl)}/api/jobs/${escapeHtml(j.id)}/download" download="${escapeHtml(j.output_filename || ("qorvex-" + j.id + ".mp4"))}">Download</a>
            </div>` : ""}
        </div>`;
    }).join("");
  }

  function setupHistory() {
    renderHistory();
  }

  // ---------- Settings ----------
  function setupSettings() {
    $("apiUrl").value = state.apiUrl;
    $("aboutBackend").textContent = state.apiUrl;

    $("saveApiUrl").addEventListener("click", () => {
      const val = $("apiUrl").value.trim().replace(/\/+$/, "");
      if (!val || !/^https?:\/\//.test(val)) {
        showConnectionResult("Enter a valid URL starting with http:// or https://", "error");
        return;
      }
      state.apiUrl = val;
      localStorage.setItem(API_KEY, val);
      $("aboutBackend").textContent = val;
      showConnectionResult("Saved. Rechecking backend…", "info");
      checkHealth(2);
    });

    $("testConnection").addEventListener("click", async () => {
      showConnectionResult("Testing…", "info");
      try {
        const res = await fetchWithTimeout(state.apiUrl + "/api/health", {}, 15000);
        if (!res.ok) {
          showConnectionResult("Backend responded with HTTP " + res.status, "error");
          return;
        }
        const data = await res.json();
        applyHealth(data);
        showConnectionResult(
          `Connected. Status: ${data.status}. FFmpeg: ${data.ffmpeg_available ? "ready" : "missing"}. ` +
          `Max upload: ${data.max_upload_mb || "?"} MB.`,
          "success"
        );
      } catch (e) {
        showConnectionResult("Connection failed. The backend may be sleeping — try again in a few seconds.", "error");
      }
    });
  }

  function showConnectionResult(msg, kind) {
    const box = $("connectionResult");
    box.textContent = msg;
    box.hidden = false;
    box.style.color = kind === "error" ? "#fca5a5"
                     : kind === "success" ? "#10b981"
                     : "#a1a1aa";
  }

  // ---------- Graphics Lab ----------
  function setupLab() {
    const canvas = $("labCanvas");
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    const scaleSlider = $("renderScale");
    const scaleVal = $("renderScaleVal");
    const motionToggle = $("motionToggle");

    let scale = parseFloat(scaleSlider.value);
    let motion = motionToggle.checked;
    let t = 0;

    scaleSlider.addEventListener("input", () => {
      scale = parseFloat(scaleSlider.value);
      scaleVal.textContent = scale.toFixed(1);
    });

    motionToggle.addEventListener("change", () => {
      motion = motionToggle.checked;
    });

    function resize() {
      const rect = canvas.parentElement.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      canvas.width = Math.max(1, Math.floor(rect.width * dpr));
      canvas.height = Math.max(1, Math.floor(rect.height * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    resize();
    window.addEventListener("resize", resize);

    function draw() {
      const w = canvas.width / (window.devicePixelRatio || 1);
      const h = canvas.height / (window.devicePixelRatio || 1);

      ctx.fillStyle = "#000000";
      ctx.fillRect(0, 0, w, h);

      const spacing = Math.max(20, 42 / scale);
      const cols = Math.ceil(w / spacing) + 1;
      const rows = Math.ceil(h / spacing) + 1;
      const cx = w / 2;
      const cy = h / 2;
      const maxDist = Math.sqrt(cx * cx + cy * cy);

      for (let i = 0; i < cols; i++) {
        for (let j = 0; j < rows; j++) {
          const x = i * spacing;
          const y = j * spacing;
          const dx = x - cx;
          const dy = y - cy;
          const dist = Math.sqrt(dx * dx + dy * dy);
          const wave = Math.sin(t * 0.0012 + dist * 0.015);
          const pulse = (wave + 1) * 0.5;
          const alpha = 0.06 + pulse * 0.35 * (1 - dist / maxDist * 0.6);
          const radius = 1 + pulse * 1.6;

          ctx.fillStyle = `rgba(16, 185, 129, ${alpha.toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(x, y, radius, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      const centerPulse = (Math.sin(t * 0.002) + 1) * 0.5;
      ctx.strokeStyle = `rgba(16, 185, 129, ${0.15 + centerPulse * 0.35})`;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(cx, cy, 30 + centerPulse * 12, 0, Math.PI * 2);
      ctx.stroke();

      if (motion) t += 16;
      requestAnimationFrame(draw);
    }

    draw();
  }

  // ---------- Boot ----------
  function init() {
    loadSettings();
    setupTabs();
    setupPreview();
    setupAdjustments();
    setupSubmit();
    setupHistory();
    setupSettings();
    setupLab();
    checkHealth(3);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();