# QORVEX Neural Rendering Engine — Release 0.1

A hybrid-ready video-processing and graphics-demo project. Release 0.1 includes a working FFmpeg video pipeline and a local browser graphics preview.

## Honest capability statement

**Working in 0.1**
- Browser video selection and local preview
- FastAPI upload endpoint with file-size and extension validation
- Background FFmpeg processing
- Resolution scaling using Lanczos
- Brightness, contrast, saturation and unsharp filters
- Output FPS conversion using FFmpeg's `fps` filter
- Job status polling and MP4 download
- Browser canvas graphics demonstration

**Not implemented in 0.1**
- Neural AI super-resolution (Real-ESRGAN)
- AI frame interpolation (RIFE)
- NVIDIA DLSS or injection into third-party games
- Cloud GPU inference
- Persistent job database or object storage

The 60 FPS option is conventional FFmpeg frame-rate conversion, not AI frame interpolation. Upscaling is Lanczos resizing, not neural reconstruction.

## Project structure

```text
QORVEX-NEURAL-RENDERING/
├── frontend/
│   ├── index.html
│   ├── style.css
│   └── app.js
├── backend/
│   ├── app/
│   │   ├── __init__.py
│   │   └── main.py
│   ├── Dockerfile
│   └── requirements.txt
├── render.yaml
├── vercel.json
└── README.md
```

## Run locally

Requirements: Python 3.11+, FFmpeg and FFprobe installed and available on PATH.

### 1. Start the API

```bash
cd backend
python -m venv .venv
# Windows: .venv\Scripts\activate
# macOS/Linux: source .venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --reload --host 0.0.0.0 --port 8000
```

Open `http://localhost:8000/docs` to inspect the API.

### 2. Start the frontend

Serve the `frontend` directory with any static web server. For example:

```bash
cd frontend
python -m http.server 5500
```

Open `http://localhost:5500`. In the API Connection panel, set `http://localhost:8000` and press Save API URL.

Do not open `index.html` as a `file://` URL; use a local web server.

## Deploy frontend to Vercel

1. Push this project to a GitHub repository.
2. In Vercel, import the repository.
3. Set **Root Directory** to `frontend`.
4. Framework preset: **Other**.
5. Build command: leave empty.
6. Output directory: `.`.
7. Deploy.
8. Open the deployed site and set the API URL to your backend HTTPS address.

`vercel.json` is included at the repository root. If Vercel's project root is set to `frontend`, Vercel will not read the root-level config. In that case, also copy `vercel.json` into `frontend/`, or set the project root to the repository root and configure the output directory as `frontend`. The simplest setup is to copy the config into `frontend/` before deploying.

## Deploy backend to Render

1. Push the repository to GitHub.
2. Create a new **Blueprint** on Render and select the repository.
3. Render reads `render.yaml`, builds `backend/Dockerfile`, and creates the API service.
4. After deployment, test `https://YOUR-SERVICE.onrender.com/api/health`.
5. Copy that HTTPS URL into the frontend's API Connection field.

The included free-tier service is suitable for small tests only. Free services may sleep, restart, have limited CPU/RAM, and use ephemeral storage. Uploaded videos, job records and outputs can disappear after restart. Large/long videos may time out or exceed memory/CPU limits. Do not use this deployment for private or important source media.

## API endpoints

- `GET /api/health` — backend and FFmpeg availability
- `GET /api/models` — explicitly reports neural models as not installed
- `POST /api/jobs` — multipart video upload and processing request
- `GET /api/jobs/{id}` — job state
- `GET /api/jobs/{id}/download` — processed MP4
- `GET /api/system/status` — processing capability report

## Next releases

- 0.2: RealESRGAN worker adapter with explicit model weights, license checks, resource limits and GPU detection.
- 0.3: RIFE interpolation worker adapter.
- 0.4: WebGPU/Three.js temporal reconstruction experiments and native game-engine integration prototype.
- 1.0: Cloud object storage, persistent database, authentication, queue workers and GPU provider.

Do not advertise neural features as available until the corresponding model weights and inference runtime are installed and tested.
