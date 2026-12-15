"""Thread-safe in-memory job store."""
import threading
import time
import uuid
from typing import Dict, List, Optional

_jobs_lock = threading.RLock()
_jobs: Dict[str, dict] = {}


def create_job(client_id: Optional[str], original_filename: str, options: dict,
               source_metadata: Optional[dict] = None) -> dict:
    job_id = uuid.uuid4().hex[:16]
    now = time.time()
    output_name = options.get("output_filename") or f"qorvex-{job_id}.mp4"
    job = {
        "id": job_id,
        "client_id": client_id,
        "status": "queued",
        "stage": "queued",
        "original_filename": original_filename,
        "output_filename": output_name,
        "options": options,
        "source_metadata": source_metadata or {},
        "progress": {
            "percent": None,
            "out_time_us": None,
            "speed": None,
            "elapsed_seconds": None,
            "eta_seconds": None,
        },
        "created_at": now,
        "started_at": None,
        "completed_at": None,
        "error": None,
        "output_ready": False,
        "output_size": None,
        "input_path": None,
        "output_path": None,
    }
    with _jobs_lock:
        _jobs[job_id] = job
    return dict(job)


def get_job(job_id: str) -> Optional[dict]:
    with _jobs_lock:
        job = _jobs.get(job_id)
        return dict(job) if job else None


def list_jobs(client_id: Optional[str] = None) -> List[dict]:
    with _jobs_lock:
        jobs = list(_jobs.values())
    if client_id is not None:
        jobs = [j for j in jobs if j.get("client_id") == client_id]
    jobs.sort(key=lambda j: j.get("created_at") or 0, reverse=True)
    return [dict(j) for j in jobs]


def update_job(job_id: str, **fields) -> Optional[dict]:
    with _jobs_lock:
        job = _jobs.get(job_id)
        if not job:
            return None
        job.update(fields)
        return dict(job)


def update_progress(job_id: str, **fields) -> Optional[dict]:
    with _jobs_lock:
        job = _jobs.get(job_id)
        if not job:
            return None
        job["progress"].update(fields)
        return dict(job)


def mark_cancelled(job_id: str) -> bool:
    """Mark a queued/processing job as cancelled. Returns False if already finalized."""
    with _jobs_lock:
        job = _jobs.get(job_id)
        if not job:
            return False
        if job["status"] in ("completed", "failed", "cancelled"):
            return False
        job["status"] = "cancelled"
        job["stage"] = "cancelled"
        job["completed_at"] = time.time()
        job["output_ready"] = False
        return True


def finalize_job(job_id: str, success: bool, error: Optional[str] = None,
                 output_size: Optional[int] = None) -> bool:
    """Finalize a job. Returns False if the job was already finalized elsewhere."""
    with _jobs_lock:
        job = _jobs.get(job_id)
        if not job:
            return False
        if job["status"] in ("completed", "failed", "cancelled"):
            return False
        now = time.time()
        if success:
            job["status"] = "completed"
            job["stage"] = "completed"
            job["completed_at"] = now
            job["output_ready"] = True
            job["output_size"] = output_size
            job["progress"]["percent"] = 100.0
            job["progress"]["eta_seconds"] = 0.0
        else:
            job["status"] = "failed"
            job["stage"] = "failed"
            job["completed_at"] = now
            job["error"] = error or "Processing failed"
        return True


def public_view(job: dict) -> dict:
    return {
        "id": job["id"],
        "status": job["status"],
        "stage": job["stage"],
        "original_filename": job["original_filename"],
        "output_filename": job["output_filename"],
        "options": job["options"],
        "source_metadata": job.get("source_metadata") or {},
        "progress": job.get("progress") or {},
        "created_at": job["created_at"],
        "started_at": job.get("started_at"),
        "completed_at": job.get("completed_at"),
        "error": job.get("error"),
        "output_ready": job.get("output_ready", False),
        "output_size": job.get("output_size"),
        "download_available": job["status"] == "completed" and job.get("output_ready", False),
    }