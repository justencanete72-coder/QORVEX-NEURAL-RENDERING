import os
import shutil
import uuid
import subprocess
from pathlib import Path
from typing import Optional

from fastapi import FastAPI, UploadFile, File, Form, BackgroundTasks, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from pydantic import BaseModel

APP_DIR = Path(__file__).resolve().parent
DATA_DIR = Path(os.getenv("QORVEX_DATA_DIR", "/tmp/qorvex-data"))
UPLOAD_DIR = DATA_DIR / "uploads"
OUTPUT_DIR = DATA_DIR / "outputs"
for directory in (UPLOAD_DIR, OUTPUT_DIR):
    directory.mkdir(parents=True, exist_ok=True)

MAX_UPLOAD_BYTES = int(os.getenv("MAX_UPLOAD_MB", "100")) * 1024 * 1024
ALLOWED_SUFFIXES = {".mp4", ".mov", ".mkv", ".webm", ".m4v", ".avi"}
JOBS: dict[str, dict] = {}

app = FastAPI(title="QORVEX Neural Rendering API", version="0.1.0")
origins = [x.strip() for x in os.getenv("CORS_ORIGINS", "*").split(",") if x.strip()]
app.add_middleware(
    CORSMiddleware,
    allow_origins=origins if origins != ["*"] else ["*"],
    allow_credentials=False,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["*"],
)

def executable(name: str) -> Optional[str]:
    return shutil.which(name)

def update_job(job_id: str, **values):
    if job_id in JOBS:
        JOBS[job_id].update(values)

def probe_video(path: Path) -> dict:
    ffprobe = executable("ffprobe")
    if not ffprobe:
        raise RuntimeError("ffprobe is not installed on the backend.")
    command = [
        ffprobe, "-v", "error", "-select_streams", "v:0",
        "-show_entries", "stream=width,height,r_frame_rate,codec_name",
        "-show_entries", "format=duration", "-of", "json", str(path)
    ]
    result = subprocess.run(command, capture_output=True, text=True, timeout=45)
    if result.returncode != 0:
        raise RuntimeError("The uploaded file could not be decoded as a video.")
    import json
    data = json.loads(result.stdout or "{}")
    streams = data.get("streams") or []
    if not streams:
        raise RuntimeError("No video stream was found in the uploaded file.")
    stream = streams[0]
    return {
        "width": stream.get("width"),
        "height": stream.get("height"),
        "fps": stream.get("r_frame_rate"),
        "codec": stream.get("codec_name"),
        "duration": float((data.get("format") or {}).get("duration") or 0)
    }

def run_processing(job_id: str, input_path: Path, output_path: Path, options: dict):
    update_job(job_id, status="processing", message="Validating source video and starting FFmpeg.")
    try:
        ffmpeg = executable("ffmpeg")
        if not ffmpeg:
            raise RuntimeError("FFmpeg is not installed on the backend.")
        metadata = probe_video(input_path)
        filters = []
        resolution = options["resolution"]
        if resolution != "source":
            height = int(resolution)
            filters.append(f"scale=-2:{height}:flags=lanczos")
        brightness = float(options["brightness"]) / 100.0
        contrast = float(options["contrast"]) / 100.0
        saturation = float(options["saturation"]) / 100.0
        filters.append(f"eq=brightness={brightness:.3f}:contrast={contrast:.3f}:saturation={saturation:.3f}")
        sharpen = float(options["sharpen"])
        if sharpen > 0:
            amount = min(sharpen, 10.0) / 10.0
            filters.append(f"unsharp=5:5:{amount:.2f}:5:5:0.0")
        if options["fps"] != "source":
            filters.append(f"fps={int(options['fps'])}")
        command = [
            ffmpeg, "-y", "-hide_banner", "-loglevel", "error",
            "-i", str(input_path), "-map", "0:v:0", "-map", "0:a?",
            "-vf", ",".join(filters), "-c:v", "libx264", "-preset", "veryfast",
            "-crf", "22", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "128k",
            "-movflags", "+faststart", str(output_path)
        ]
        update_job(job_id, message="FFmpeg is processing the video. This may take a while on free-tier CPU.")
        result = subprocess.run(command, capture_output=True, text=True, timeout=int(os.getenv("PROCESS_TIMEOUT_SECONDS", "1800")))
        if result.returncode != 0 or not output_path.exists():
            detail = (result.stderr or "Unknown FFmpeg error")[-1800:]
            raise RuntimeError(f"FFmpeg processing failed: {detail}")
        out_meta = probe_video(output_path)
        update_job(
            job_id, status="completed", message="Video processing completed successfully.",
            output_metadata=out_meta, output_size=output_path.stat().st_size,
            download_url=f"/api/jobs/{job_id}/download"
        )
    except subprocess.TimeoutExpired:
        update_job(job_id, status="failed", error="Processing timed out. Try a shorter or smaller video.")
    except Exception as exc:
        update_job(job_id, status="failed", error=str(exc))
    finally:
        try:
            input_path.unlink(missing_ok=True)
        except Exception:
            pass

@app.get("/")
def root():
    return {"name": "QORVEX Neural Rendering API", "version": "0.1.0", "docs": "/docs"}

@app.get("/api/health")
def health():
    return {
        "status": "ok",
        "version": "0.1.0",
        "ffmpeg_available": executable("ffmpeg") is not None,
        "ffprobe_available": executable("ffprobe") is not None,
        "capabilities": {
            "ffmpeg_video_processing": executable("ffmpeg") is not None,
            "resolution_scaling": True,
            "color_adjustments": True,
            "sharpen_filter": True,
            "fps_conversion": True,
            "ai_super_resolution": False,
            "ai_frame_interpolation": False,
            "nvidia_dlss": False
        }
    }

@app.get("/api/models")
def models():
    return {
        "installed": [],
        "available_integrations": ["Real-ESRGAN (not configured)", "RIFE (not configured)"],
        "notice": "No neural models are active in release 0.1. The current video pipeline uses FFmpeg filters."
    }

@app.post("/api/jobs")
async def create_job(
    background_tasks: BackgroundTasks,
    file: UploadFile = File(...),
    resolution: str = Form("source"),
    fps: str = Form("source"),
    brightness: float = Form(0),
    contrast: float = Form(100),
    saturation: float = Form(100),
    sharpen: float = Form(0),
):
    suffix = Path(file.filename or "").suffix.lower()
    if suffix not in ALLOWED_SUFFIXES:
        raise HTTPException(400, "Unsupported file extension. Use MP4, MOV, MKV, WebM, M4V or AVI.")
    if resolution not in {"source", "480", "720", "1080", "1440", "2160"}:
        raise HTTPException(400, "Invalid output resolution.")
    if fps not in {"source", "30", "60"}:
        raise HTTPException(400, "Invalid output FPS.")
    if not (-30 <= brightness <= 30 and 50 <= contrast <= 150 and 0 <= saturation <= 180 and 0 <= sharpen <= 10):
        raise HTTPException(400, "One or more adjustment values are outside the allowed range.")

    job_id = str(uuid.uuid4())
    input_path = UPLOAD_DIR / f"{job_id}{suffix}"
    output_path = OUTPUT_DIR / f"{job_id}.mp4"
    size = 0
    try:
        with input_path.open("wb") as destination:
            while chunk := await file.read(1024 * 1024):
                size += len(chunk)
                if size > MAX_UPLOAD_BYTES:
                    destination.close()
                    input_path.unlink(missing_ok=True)
                    raise HTTPException(413, f"Upload exceeds the {MAX_UPLOAD_BYTES // (1024*1024)} MB limit.")
                destination.write(chunk)
    finally:
        await file.close()

    if size == 0:
        input_path.unlink(missing_ok=True)
        raise HTTPException(400, "The uploaded file is empty.")

    JOBS[job_id] = {
        "id": job_id, "status": "queued", "message": "Upload received. Job is queued.",
        "filename": Path(file.filename or "video").name, "input_size": size,
        "output_metadata": None, "output_size": None, "error": None
    }
    options = {
        "resolution": resolution, "fps": fps, "brightness": brightness,
        "contrast": contrast, "saturation": saturation, "sharpen": sharpen
    }
    background_tasks.add_task(run_processing, job_id, input_path, output_path, options)
    return JOBS[job_id]

@app.get("/api/jobs/{job_id}")
def get_job(job_id: str):
    job = JOBS.get(job_id)
    if not job:
        raise HTTPException(404, "Job not found. Free-tier server restarts may clear in-memory job history.")
    return job

@app.get("/api/jobs/{job_id}/download")
def download_job(job_id: str):
    job = JOBS.get(job_id)
    if not job or job.get("status") != "completed":
        raise HTTPException(404, "Completed output not found.")
    path = OUTPUT_DIR / f"{job_id}.mp4"
    if not path.exists():
        raise HTTPException(410, "Output file is no longer available. Temporary storage may have been cleared.")
    return FileResponse(path, media_type="video/mp4", filename="qorvex-enhanced-video.mp4")

@app.get("/api/system/status")
def system_status():
    return {
        "cpu_processing": True,
        "gpu_acceleration": False,
        "webgpu_client_preview": True,
        "neural_video_models": False,
        "storage": "temporary filesystem; files may be lost on restart"
    }
