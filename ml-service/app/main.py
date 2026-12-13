
from fastapi import FastAPI
from app.routes.prediction import router as prediction_router

app = FastAPI(
    title="Fire Detection and Prediction API",
    description="API for fire classification and time-to-fire prediction",
    version="1.0.0"
)

app.include_router(prediction_router, prefix="/api", tags=["Prediction"])


@app.get("/")
def home():
    return {
        "message": "Fire Prediction API is running",
        "status": "OK"
    }


@app.get("/health")
def health():
    return {
        "status": "healthy"
    }
