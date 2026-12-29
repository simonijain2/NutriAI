from contextlib import asynccontextmanager
from pathlib import Path
import sqlite3
import os, hmac, hashlib, base64, json, secrets, urllib.request, urllib.error, smtplib
from email.message import EmailMessage
from datetime import datetime, timezone, timedelta

from fastapi import FastAPI, HTTPException, Depends, Header
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

BASE_DIR = Path(__file__).resolve().parent

DB_PATH = Path(
    os.getenv("NUTRIAI_DB_PATH", str(BASE_DIR / "nutriai.db"))
)

DB_PATH.parent.mkdir(parents=True, exist_ok=True)
SECRET_KEY = os.getenv("NUTRIAI_SECRET_KEY", "change-this-development-secret-before-deploying")
OPENAI_API_KEY = os.getenv("OPENAI_API_KEY", "")
OPENAI_MODEL = os.getenv("OPENAI_MODEL", "gpt-4o-mini")
SMTP_HOST = os.getenv("SMTP_HOST", "")
SMTP_PORT = int(os.getenv("SMTP_PORT", "587"))
SMTP_USER = os.getenv("SMTP_USER", "")
SMTP_PASSWORD = os.getenv("SMTP_PASSWORD", "")
FRONTEND_URL = os.getenv("FRONTEND_URL", "http://localhost:5173")

MEALS = [
    {"id": 1, "name": "Paneer quinoa bowl", "meal_type": "lunch", "diet": "vegetarian", "calories": 450, "protein": 28, "carbs": 48, "fat": 15, "price": 549},
    {"id": 2, "name": "Greek yogurt and berries", "meal_type": "breakfast", "diet": "vegetarian", "calories": 260, "protein": 20, "carbs": 32, "fat": 6, "price": 500},
    {"id": 3, "name": "Chickpea salad", "meal_type": "lunch", "diet": "vegan", "calories": 380, "protein": 17, "carbs": 55, "fat": 10, "price": 599},
    {"id": 4, "name": "Tofu stir-fry with rice", "meal_type": "dinner", "diet": "vegan", "calories": 420, "protein": 22, "carbs": 56, "fat": 12, "price": 649},
    {"id": 5, "name": "Grilled chicken with sweet potato", "meal_type": "dinner", "diet": "non-vegetarian", "calories": 510, "protein": 42, "carbs": 48, "fat": 14, "price": 699},
    {"id": 6, "name": "Oats with milk and banana", "meal_type": "breakfast", "diet": "vegetarian", "calories": 330, "protein": 14, "carbs": 55, "fat": 7, "price": 529},
    {"id": 7, "name": "Egg and avocado toast", "meal_type": "breakfast", "diet": "non-vegetarian", "calories": 390, "protein": 21, "carbs": 34, "fat": 18, "price": 579},
    {"id": 8, "name": "Lentil dal with brown rice", "meal_type": "dinner", "diet": "vegan", "calories": 440, "protein": 19, "carbs": 72, "fat": 8, "price": 619},
]

MEAL_DETAILS = {
  1: {"cuisine":"indian","ingredients":["paneer","quinoa","spinach"],"allergens":["milk"]},
  2: {"cuisine":"mediterranean","ingredients":["greek yogurt","berries"],"allergens":["milk"]},
  3: {"cuisine":"mediterranean","ingredients":["chickpeas","cucumber","tomato"],"allergens":[]},
  4: {"cuisine":"asian","ingredients":["tofu","soy sauce","rice"],"allergens":["soy"]},
  5: {"cuisine":"western","ingredients":["chicken","sweet potato"],"allergens":[]},
  6: {"cuisine":"indian","ingredients":["oats","milk","banana"],"allergens":["milk","gluten"]},
  7: {"cuisine":"western","ingredients":["egg","avocado","bread"],"allergens":["egg","gluten"]},
  8: {"cuisine":"indian","ingredients":["lentils","brown rice"],"allergens":[]},
}
for _meal in MEALS:
    _meal.update(MEAL_DETAILS[_meal["id"]])

def get_connection():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn

def initialize_database():
    with get_connection() as conn:
        conn.execute("""CREATE TABLE IF NOT EXISTS users (
            id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL,
            email TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL,
            created_at TEXT NOT NULL)""")
        conn.execute("""CREATE TABLE IF NOT EXISTS password_resets (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, token_hash TEXT NOT NULL UNIQUE, expires_at TEXT NOT NULL, used INTEGER NOT NULL DEFAULT 0)""")
        conn.execute("""CREATE TABLE IF NOT EXISTS user_profiles (
            user_id INTEGER PRIMARY KEY, goal TEXT NOT NULL DEFAULT 'maintenance',
            diet TEXT NOT NULL DEFAULT 'vegetarian', cuisine TEXT NOT NULL DEFAULT 'any',
            allergies TEXT NOT NULL DEFAULT '[]', dislikes TEXT NOT NULL DEFAULT '[]',
            max_price INTEGER NOT NULL DEFAULT 700, updated_at TEXT NOT NULL)""")
        conn.execute("""CREATE TABLE IF NOT EXISTS meal_feedback (
            id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL,
            meal_id INTEGER NOT NULL, rating INTEGER NOT NULL,
            created_at TEXT NOT NULL, UNIQUE(user_id, meal_id))""")
        conn.execute("""CREATE TABLE IF NOT EXISTS food_logs (
            id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER,
            meal_id INTEGER NOT NULL, meal_name TEXT NOT NULL,
            calories INTEGER NOT NULL, protein REAL NOT NULL, logged_at TEXT NOT NULL)""")
        columns = [row[1] for row in conn.execute("PRAGMA table_info(food_logs)")]
        if "user_id" not in columns:
            conn.execute("ALTER TABLE food_logs ADD COLUMN user_id INTEGER")
        conn.commit()

class RegisterRequest(BaseModel):
    name: str = Field(min_length=2, max_length=80)
    email: str = Field(min_length=5, max_length=200)
    password: str = Field(min_length=8, max_length=128)

class LoginRequest(BaseModel):
    email: str
    password: str

class ForgotPasswordRequest(BaseModel):
    email: str

class ResetPasswordRequest(BaseModel):
    token: str
    new_password: str = Field(min_length=8, max_length=128)

def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode(), salt, 210000)
    return base64.urlsafe_b64encode(salt).decode() + "." + base64.urlsafe_b64encode(digest).decode()

def verify_password(password: str, stored: str) -> bool:
    try:
        salt_s, digest_s = stored.split(".")
        salt = base64.urlsafe_b64decode(salt_s)
        expected = base64.urlsafe_b64decode(digest_s)
        actual = hashlib.pbkdf2_hmac("sha256", password.encode(), salt, 210000)
        return hmac.compare_digest(actual, expected)
    except Exception:
        return False

def create_token(user_id: int) -> str:
    payload = base64.urlsafe_b64encode(json.dumps({"sub": user_id, "exp": int((datetime.now(timezone.utc)+timedelta(days=7)).timestamp())}).encode()).decode().rstrip("=")
    signature = hmac.new(SECRET_KEY.encode(), payload.encode(), hashlib.sha256).hexdigest()
    return payload + "." + signature

def current_user(authorization: str | None = Header(default=None)):
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Please sign in to continue.")
    token = authorization.split(" ", 1)[1]
    try:
        payload, signature = token.rsplit(".", 1)
        expected = hmac.new(SECRET_KEY.encode(), payload.encode(), hashlib.sha256).hexdigest()
        if not hmac.compare_digest(signature, expected): raise ValueError()
        data = json.loads(base64.urlsafe_b64decode(payload + "=" * (-len(payload) % 4)))
        if data["exp"] < int(datetime.now(timezone.utc).timestamp()): raise ValueError()
        with get_connection() as conn:
            user = conn.execute("SELECT id, name, email FROM users WHERE id=?", (data["sub"],)).fetchone()
        if not user: raise ValueError()
        return dict(user)
    except Exception:
        raise HTTPException(status_code=401, detail="Your session is invalid or expired. Please sign in again.")

@asynccontextmanager
async def lifespan(app: FastAPI):
    initialize_database()
    yield

app = FastAPI(
    title="NutriAI API",
    description="Starter API for personalized meal recommendations and food logging.",
    version="1.0.0",
    lifespan=lifespan,
)

app.add_middleware(
CORSMiddleware,
allow_origins=["*"],
allow_credentials=False,
allow_methods=["*"],
allow_headers=["*"],
)


class RecommendationRequest(BaseModel):
    goal: str = Field(pattern="^(weight_loss|maintenance|muscle_gain)$")
    diet: str = Field(pattern="^(vegetarian|vegan|non-vegetarian)$")
    preferred_meal: str = Field(default="any", pattern="^(any|breakfast|lunch|dinner)$")
    cuisine: str = Field(default="any", pattern="^(any|indian|mediterranean|asian|western)$")
    allergies: list[str] = Field(default_factory=list, max_length=20)
    dislikes: list[str] = Field(default_factory=list, max_length=30)
    max_price: int = Field(default=700, ge=500, le=700)

class ProfileRequest(BaseModel):
    goal: str = Field(default="maintenance", pattern="^(weight_loss|maintenance|muscle_gain)$")
    diet: str = Field(default="vegetarian", pattern="^(vegetarian|vegan|non-vegetarian)$")
    cuisine: str = Field(default="any", pattern="^(any|indian|mediterranean|asian|western)$")
    allergies: list[str] = Field(default_factory=list, max_length=20)
    dislikes: list[str] = Field(default_factory=list, max_length=30)
    max_price: int = Field(default=700, ge=500, le=700)

class FeedbackRequest(BaseModel):
    meal_id: int
    rating: int = Field(ge=-1, le=1)

class FoodLogRequest(BaseModel):
    meal_id: int

@app.get("/")
def root():
    return {"message": "Welcome to NutriAI API", "docs": "/docs"}

@app.get("/api/health")
def health():
    return {"status": "ok", "message": "NutriAI backend is running"}

@app.post("/api/auth/register")
def register(request: RegisterRequest):
    email = request.email.strip().lower()
    if "@" not in email:
        raise HTTPException(status_code=400, detail="Enter a valid email address.")
    try:
        with get_connection() as conn:
            cursor = conn.execute("INSERT INTO users (name,email,password_hash,created_at) VALUES (?,?,?,?)",
                (request.name.strip(), email, hash_password(request.password), datetime.now(timezone.utc).isoformat()))
            user_id = cursor.lastrowid
            conn.commit()
    except sqlite3.IntegrityError:
        raise HTTPException(status_code=409, detail="An account with this email already exists.")
    return {"access_token": create_token(user_id), "token_type": "bearer", "user": {"id": user_id, "name": request.name.strip(), "email": email}}

@app.post("/api/auth/login")
def login(request: LoginRequest):
    with get_connection() as conn:
        user = conn.execute("SELECT * FROM users WHERE email=?", (request.email.strip().lower(),)).fetchone()
    if not user or not verify_password(request.password, user["password_hash"]):
        raise HTTPException(status_code=401, detail="Incorrect email or password.")
    return {"access_token": create_token(user["id"]), "token_type": "bearer", "user": {"id": user["id"], "name": user["name"], "email": user["email"]}}


def send_reset_email(email: str, token: str):
    if not all([SMTP_HOST, SMTP_USER, SMTP_PASSWORD]):
        raise HTTPException(status_code=503, detail="Password reset email is not configured on the backend.")
    msg = EmailMessage()
    msg["Subject"] = "Reset your NutriAI password"
    msg["From"] = SMTP_USER
    msg["To"] = email
    msg.set_content(f"Reset your password within 30 minutes: {FRONTEND_URL}/?reset_token={token}")
    with smtplib.SMTP(SMTP_HOST, SMTP_PORT, timeout=15) as server:
        server.starttls()
        server.login(SMTP_USER, SMTP_PASSWORD)
        server.send_message(msg)

@app.post("/api/auth/forgot-password")
def forgot_password(request: ForgotPasswordRequest):
    email = request.email.strip().lower()
    with get_connection() as conn:
        user = conn.execute("SELECT id FROM users WHERE email=?", (email,)).fetchone()
        if user:
            token = secrets.token_urlsafe(32)
            token_hash = hashlib.sha256(token.encode()).hexdigest()
            expiry = (datetime.now(timezone.utc) + timedelta(minutes=30)).isoformat()
            conn.execute("UPDATE password_resets SET used=1 WHERE user_id=?", (user["id"],))
            conn.execute("INSERT INTO password_resets (user_id,token_hash,expires_at) VALUES (?,?,?)", (user["id"],token_hash,expiry))
            conn.commit()
    if user:
        send_reset_email(email, token)
    return {"message": "If an account exists for this email, a reset link has been sent."}

@app.post("/api/auth/reset-password")
def reset_password(request: ResetPasswordRequest):
    token_hash = hashlib.sha256(request.token.encode()).hexdigest()
    with get_connection() as conn:
        row = conn.execute("SELECT id,user_id,expires_at FROM password_resets WHERE token_hash=? AND used=0", (token_hash,)).fetchone()
        if not row or datetime.fromisoformat(row["expires_at"]) < datetime.now(timezone.utc):
            raise HTTPException(status_code=400, detail="Reset link is invalid or expired.")
        conn.execute("UPDATE users SET password_hash=? WHERE id=?", (hash_password(request.new_password),row["user_id"]))
        conn.execute("UPDATE password_resets SET used=1 WHERE id=?", (row["id"],))
        conn.commit()
    return {"message": "Password updated. Please sign in."}

@app.get("/api/auth/me")
def me(user=Depends(current_user)):
    return user

@app.get("/api/meals")
def get_meals():
    return MEALS

def get_ai_recommendations(candidates, goal, diet, preferred_meal):
    """Optional OpenAI-powered ranking. Returns None when no API key/provider response is available."""
    if not OPENAI_API_KEY:
        return None
    prompt = {
        "goal": goal, "diet": diet, "meal_type": preferred_meal,
        "available_meals": [{k: meal[k] for k in ("id", "name", "meal_type", "diet", "calories", "protein", "carbs", "fat")} for meal in candidates],
        "instruction": "Select the best four available meals for the goal and preferences. Return JSON only: {\"recommendations\":[{\"id\":number,\"reason\":string}]}. Only use supplied meal IDs. Keep reasons concise. Do not make medical claims."
    }
    body = json.dumps({"model": OPENAI_MODEL, "messages": [{"role": "user", "content": json.dumps(prompt)}], "response_format": {"type": "json_object"}, "temperature": 0.3}).encode()
    req = urllib.request.Request("https://api.openai.com/v1/chat/completions", data=body,
        headers={"Authorization": f"Bearer {OPENAI_API_KEY}", "Content-Type": "application/json"}, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=12) as response:
            result = json.loads(response.read())
        content = json.loads(result["choices"][0]["message"]["content"])
        by_id = {meal["id"]: meal for meal in candidates}
        selected = []
        for item in content.get("recommendations", []):
            meal = by_id.get(item.get("id"))
            if meal and meal not in selected:
                selected.append({**meal, "score": 0, "reason": str(item.get("reason", "Selected by AI based on your preferences"))[:240]})
        return selected[:4] or None
    except Exception:
        return None

@app.post("/api/recommendations")
def recommend_meals(request: RecommendationRequest, user=Depends(current_user)):
    candidates = [
        meal for meal in MEALS
        if (request.diet == "non-vegetarian" or meal["diet"] in ("vegetarian", "vegan"))
        and (request.diet != "vegan" or meal["diet"] == "vegan")
        and (request.preferred_meal == "any" or meal["meal_type"] == request.preferred_meal)
        and (request.cuisine == "any" or meal["cuisine"] == request.cuisine)
        and meal["price"] <= request.max_price
        and not set(x.lower().strip() for x in request.allergies).intersection(meal["allergens"])
        and not any(x.lower().strip() in " ".join([meal["name"], *meal["ingredients"]]).lower()
                    for x in request.dislikes if x.strip())
    ]

    if not candidates:
        raise HTTPException(status_code=404, detail="No meals match those filters.")

    # A transparent starter scoring rule, not a trained ML model.
    def score(meal):
        value = meal["protein"] * 1.5
        if request.goal == "muscle_gain":
            value += meal["protein"] * 1.2
        elif request.goal == "weight_loss":
            value -= meal["calories"] * 0.025
        else:
            value -= abs(meal["calories"] - 400) * 0.01
        return round(value, 2)

    with get_connection() as conn:
        feedback_rows = conn.execute("SELECT meal_id, rating FROM meal_feedback WHERE user_id=?", (user["id"],)).fetchall()
    feedback = {row["meal_id"]: row["rating"] for row in feedback_rows}
    ranked = sorted(candidates, key=lambda meal: score(meal) + feedback.get(meal["id"], 0) * 12, reverse=True)[:4]
    ai_ranked = get_ai_recommendations(ranked, request.goal, request.diet, request.preferred_meal)
    recommendations = ai_ranked or [
        {**meal, "score": score(meal),
         "reason": (f"A strong match for your {request.goal.replace('_', ' ')} goal: "
                    f"{meal['protein']}g protein and {meal['calories']} kcal, filtered for your {request.diet} preference.")}
        for meal in ranked]
    return {
        "goal": request.goal,
        "diet": request.diet,
        "recommendations": recommendations,
        "engine": "openai-assisted-ranking" if ai_ranked else "nutrition-score-plus-feedback",
        "note": ("AI-assisted suggestions after preference and allergy filters. Demo guidance, not medical advice." if ai_ranked else "Ranked using nutrition score and your saved feedback. This is a starter recommender, not a trained ML model. Demo guidance, not medical advice.")
    }


@app.get("/api/profile")
def get_profile(user=Depends(current_user)):
    with get_connection() as conn:
        row = conn.execute("SELECT * FROM user_profiles WHERE user_id=?", (user["id"],)).fetchone()
    if not row:
        return {"goal":"maintenance","diet":"vegetarian","cuisine":"any","allergies":[],"dislikes":[],"max_price":700}
    result = dict(row)
    result["allergies"] = json.loads(result["allergies"])
    result["dislikes"] = json.loads(result["dislikes"])
    return result

@app.put("/api/profile")
def save_profile(request: ProfileRequest, user=Depends(current_user)):
    with get_connection() as conn:
        conn.execute("""INSERT INTO user_profiles
          (user_id,goal,diet,cuisine,allergies,dislikes,max_price,updated_at)
          VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET
          goal=excluded.goal,diet=excluded.diet,cuisine=excluded.cuisine,
          allergies=excluded.allergies,dislikes=excluded.dislikes,
          max_price=excluded.max_price,updated_at=excluded.updated_at""",
          (user["id"],request.goal,request.diet,request.cuisine,
           json.dumps([x.strip().lower() for x in request.allergies if x.strip()]),
           json.dumps([x.strip().lower() for x in request.dislikes if x.strip()]),
           request.max_price,datetime.now(timezone.utc).isoformat()))
        conn.commit()
    return {"message":"Preferences saved",**request.model_dump()}

@app.post("/api/feedback")
def save_feedback(request: FeedbackRequest, user=Depends(current_user)):
    if not any(m["id"] == request.meal_id for m in MEALS):
        raise HTTPException(status_code=404, detail="Meal not found.")
    with get_connection() as conn:
        conn.execute("""INSERT INTO meal_feedback(user_id,meal_id,rating,created_at)
          VALUES(?,?,?,?) ON CONFLICT(user_id,meal_id) DO UPDATE SET
          rating=excluded.rating,created_at=excluded.created_at""",
          (user["id"],request.meal_id,request.rating,datetime.now(timezone.utc).isoformat()))
        conn.commit()
    return {"message":"Thanks! Your feedback will influence future rankings."}

@app.post("/api/food-logs")
def create_food_log(request: FoodLogRequest, user=Depends(current_user)):
    meal = next((item for item in MEALS if item["id"] == request.meal_id), None)
    if meal is None:
        raise HTTPException(status_code=404, detail="Meal not found.")

    logged_at = datetime.now(timezone.utc).isoformat()
    with get_connection() as conn:
        cursor = conn.execute(
            """INSERT INTO food_logs (user_id, meal_id, meal_name, calories, protein, logged_at)
               VALUES (?, ?, ?, ?, ?, ?)""",
            (user["id"], meal["id"], meal["name"], meal["calories"], meal["protein"], logged_at),
        )
        conn.commit()
        log_id = cursor.lastrowid

    return {"id": log_id, "meal": meal, "logged_at": logged_at}

@app.get("/api/food-logs")
def get_food_logs(user=Depends(current_user)):
    with get_connection() as conn:
        rows = conn.execute(
            "SELECT id, meal_id, meal_name, calories, protein, logged_at FROM food_logs WHERE user_id=? ORDER BY id DESC"
            , (user["id"],)).fetchall()
    return [dict(row) for row in rows]
