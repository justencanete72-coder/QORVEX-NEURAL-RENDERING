(() => {
  const $ = id => document.getElementById(id);
  const MAX_BYTES = 100 * 1024 * 1024;
  let selectedFile = null, activeJob = null, pollTimer = null, previewUrl = null;
  let apiBase = (localStorage.getItem("qorvex_api_url") || "https://qorvex-api-airb.onrender.com").replace(/\/+$/, "");
  $("apiUrl").value = apiBase;

  function setApiState(text, ok) {
    $("apiState").textContent = text;
    $("apiState").previousElementSibling.style.background = ok ? "#43dc64" : "#d4a94d";
  }
  async function api(path, options={}) {
    const response = await fetch(apiBase + path, options);
    if (!response.ok) {
      let message = `HTTP ${response.status}`;
      try { const body = await response.json(); message = body.detail || message; } catch {}
      throw new Error(message);
    }
    return response;
  }
  async function checkHealth() {
    $("apiHealth").textContent = "Checking…";
    $("ffmpegHealth").textContent = "Checking…";
    try {
      const data = await (await api("/api/health")).json();
      $("apiHealth").textContent = "Online";
      $("ffmpegHealth").textContent = data.ffmpeg_available ? "Available" : "Missing";
      setApiState("API ONLINE", true);
    } catch (err) {
      $("apiHealth").textContent = "Offline";
      $("ffmpegHealth").textContent = "Unknown";
      setApiState("API OFFLINE", false);
    }
  }
  $("saveApi").addEventListener("click", () => {
    let value = $("apiUrl").value.trim().replace(/\/+$/, "");
    if (!/^https?:\/\/.+/i.test(value)) { alert("Enter a valid backend URL, including https://"); return; }
    apiBase = value; localStorage.setItem("qorvex_api_url", value); checkHealth();
  });
  $("refreshHealth").addEventListener("click", checkHealth);

  function chooseFile(file) {
    if (!file) return;
    if (!file.type.startsWith("video/")) { alert("Please select a video file."); return; }
    if (file.size > MAX_BYTES) { alert("This release allows uploads up to 100 MB."); return; }
    selectedFile = file;
    $("fileName").textContent = `${file.name} · ${(file.size/1024/1024).toFixed(1)} MB`;
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = URL.createObjectURL(file);
    $("preview").src = previewUrl; $("previewWrap").hidden = false;
    $("sourceMeta").textContent = file.type.toUpperCase() || "VIDEO";
    $("processBtn").disabled = false;
  }
  $("fileInput").addEventListener("change", e => chooseFile(e.target.files[0]));
  $("clearFile").addEventListener("click", () => {
    selectedFile = null; $("fileInput").value = ""; $("preview").removeAttribute("src");
    $("preview").load(); $("previewWrap").hidden = true; $("processBtn").disabled = true;
    $("fileName").textContent = "No file selected";
  });
  const drop = $("dropZone");
  ["dragenter","dragover"].forEach(name => drop.addEventListener(name, e => {e.preventDefault();drop.classList.add("drag")}));
  ["dragleave","drop"].forEach(name => drop.addEventListener(name, e => {e.preventDefault();drop.classList.remove("drag")}));
  drop.addEventListener("drop", e => chooseFile(e.dataTransfer.files[0]));

  ["brightness","contrast","saturation","sharp"].forEach(id => {
    $(id).addEventListener("input", () => {
      const suffix = id === "brightness" ? "" : "%";
      $(id+"Out").textContent = $(id).value + suffix;
    });
  });
  function showJob(job) {
    $("jobPanel").hidden = false;
    $("jobTitle").textContent = job.status === "completed" ? "Processing complete" : job.status === "failed" ? "Processing failed" : "Processing video";
    $("jobPercent").textContent = job.status === "completed" ? "100%" : job.status === "processing" ? "Running" : job.status;
    $("progressBar").style.width = job.status === "completed" ? "100%" : job.status === "processing" ? "55%" : "8%";
    $("jobMessage").textContent = job.error || job.message || "Working…";
    $("downloadBtn").hidden = job.status !== "completed";
    if (job.status === "completed") $("downloadBtn").href = apiBase + `/api/jobs/${job.id}/download`;
    if (job.status === "failed") $("progressBar").style.background = "#d66c60";
  }
  async function pollJob(id) {
    try {
      const job = await (await api(`/api/jobs/${id}`)).json();
      showJob(job);
      if (job.status === "queued" || job.status === "processing") pollTimer = setTimeout(() => pollJob(id), 2000);
      else { $("processBtn").disabled = false; activeJob = null; }
    } catch (err) {
      $("jobMessage").textContent = "Could not read job status: " + err.message;
      $("processBtn").disabled = false; activeJob = null;
    }
  }
  $("processBtn").addEventListener("click", async () => {
    if (!selectedFile || activeJob) return;
    $("processBtn").disabled = true; $("processBtn").textContent = "UPLOADING…";
    $("jobPanel").hidden = false; $("jobMessage").textContent = "Uploading video to backend…";
    $("downloadBtn").hidden = true;
    const form = new FormData();
    form.append("file", selectedFile);
    form.append("resolution", $("resolution").value);
    form.append("fps", $("fps").value);
    form.append("brightness", $("brightness").value);
    form.append("contrast", $("contrast").value);
    form.append("saturation", $("saturation").value);
    form.append("sharpen", $("sharp").value);
    try {
      const job = await (await api("/api/jobs", {method:"POST", body:form})).json();
      activeJob = job.id; showJob(job); pollJob(job.id);
    } catch (err) {
      $("jobMessage").textContent = "Upload failed: " + err.message;
      $("processBtn").disabled = false;
    } finally { $("processBtn").textContent = "PROCESS VIDEO"; }
  });

  // Honest local graphics preview: animated procedural canvas, not game injection or DLSS.
  const canvas = $("graphicsCanvas"), ctx = canvas.getContext("2d");
  const lowCanvas = document.createElement("canvas");
  const lowCtx = lowCanvas.getContext("2d");
  let t = 0;
  function draw(now) {
    const scale = +$("renderScale").value / 100;
    $("scaleOut").textContent = Math.round(scale*100)+"%";
    const w = Math.max(160, Math.round(canvas.width*scale)), h = Math.max(90, Math.round(canvas.height*scale));
    if (lowCanvas.width !== w || lowCanvas.height !== h) { lowCanvas.width=w; lowCanvas.height=h; }
    const c = lowCtx;
    const grad = c.createLinearGradient(0,0,0,h); grad.addColorStop(0,"#14291c"); grad.addColorStop(1,"#050906");
    c.fillStyle=grad;c.fillRect(0,0,w,h);
    c.fillStyle="#233d2a";
    for(let i=0;i<18;i++){let bw=w*.04,bh=h*(.1+(i*17%35)/100);c.fillRect(i*w/18,h*.66-bh,bw,bh)}
    c.fillStyle="#102016";c.beginPath();c.moveTo(w*.37,h*.65);c.lineTo(w*.63,h*.65);c.lineTo(w*1.1,h);c.lineTo(-w*.1,h);c.fill();
    c.strokeStyle="#74ef8a";c.globalAlpha=.7;c.lineWidth=2;c.beginPath();c.moveTo(w*.5,h*.66);c.lineTo(w*.5,h);c.stroke();c.globalAlpha=1;
    let x=w*(.5+Math.sin(t*.001)*.13), y=h*.79;
    c.fillStyle="#65f080";c.shadowColor="#65f080";c.shadowBlur=14;c.fillRect(x-w*.045,y,w*.09,h*.018);c.shadowBlur=0;
    ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality="high";ctx.clearRect(0,0,canvas.width,canvas.height);ctx.drawImage(lowCanvas,0,0,canvas.width,canvas.height);
    if($("motionToggle").checked)t=now;
    requestAnimationFrame(draw);
  }
  requestAnimationFrame(draw);
  checkHealth();
})();