# NutriAI

A beginner-friendly full-stack nutrition application built with React, FastAPI and SQLite.

## Features in this starter
- User registration and login with password hashing and signed session tokens
- Private, per-user food diary
- Nutrition dashboard
- Goal, diet and meal-type preferences
- Personalized goal/diet/meal recommendations with explainable nutrition scoring (AI-style demo; no external AI model/API key required)
- Food diary backed by SQLite
- FastAPI interactive API documentation

## Requirements
- Python 3.10+
- Node.js 20 LTS (or a current supported LTS)
- npm

## Run on Windows

### 1. Backend
Open PowerShell in the project folder:

```powershell
cd backend
py -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install --upgrade pip
pip install -r requirements.txt
uvicorn main:app --reload
```

If PowerShell blocks activation, run this once in the same terminal:
```powershell
Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass
.\.venv\Scripts\Activate.ps1
```

Backend: http://127.0.0.1:8000  
API docs: http://127.0.0.1:8000/docs

### 2. Frontend
Open a SECOND PowerShell terminal:

```powershell
cd frontend
npm install
npm run dev
```

Frontend: http://localhost:5173

Keep both terminals running while using the app.

## Authentication configuration

For local development, the API uses a development signing secret. Before deployment, set a strong random `NUTRIAI_SECRET_KEY` environment variable on the backend. Passwords are stored as PBKDF2 hashes; food diary entries are scoped to the signed-in user.

To enable generated AI meal ranking, set `OPENAI_API_KEY` in the backend environment (and optionally `OPENAI_MODEL`). Without this key, the app automatically uses its explainable nutrition-scoring fallback. In PowerShell, set these before starting Uvicorn, for example: `$env:OPENAI_API_KEY="your-key"` and `$env:NUTRIAI_SECRET_KEY="a-long-random-secret"`. Never put a real key in frontend code or commit it to Git.

This starter does not yet include email verification, password reset, rate limiting, refresh tokens, or production security review.

## Important
The recommendation logic is an explainable, rule-based AI-style demo, not a trained ML model or medical advice. The food examples are illustrative. Before real-world use, add validated nutrition data, authentication, privacy/security controls, tests, and qualified dietitian review.

## Deployment direction
- Frontend: Vercel
- FastAPI backend: Render
- Database: managed PostgreSQL
- Set `VITE_API_URL` in Vercel to the deployed backend URL.
- Configure backend CORS to allow your deployed frontend domain.
