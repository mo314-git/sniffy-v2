
import joblib
import numpy as np
import pandas as pd

from pathlib import Path


MODEL_PATH = (
    Path(__file__).resolve().parents[2]
    / "model"
    / "sniffy_classifier.joblib"
)

# Load the saved model bundle
bundle = joblib.load(MODEL_PATH)

model = bundle["model"]
FEATURES = bundle["features"]
NAMES = bundle["classes"]
N = bundle["N"]


SENSORS = [
    "Temperature[C]",
    "Humidity[%]",
    "TVOC[ppb]",
    "eCO2[ppm]",
    "Raw H2",
    "Raw Ethanol",
    "Pressure[hPa]",
    "PM1.0",
    "PM2.5",
    "NC0.5",
    "NC1.0",
    "NC2.5"
]

TREND_COLS = [
    "TVOC[ppb]",
    "PM2.5",
    "NC0.5",
    "Raw H2",
    "Raw Ethanol"
]

LOG_COLS = {
    "TVOC[ppb]",
    "PM2.5",
    "NC0.5"
}


def build_features(raw: pd.DataFrame) -> pd.DataFrame:
    """
    Build exactly the same features used during classifier training.
    Readings must be ordered oldest first.
    """

    f = raw[SENSORS].copy().reset_index(drop=True)

    for c in TREND_COLS:

        x = (
            np.log1p(f[c].clip(lower=0))
            if c in LOG_COLS
            else f[c]
        )

        f[f"{c}_d60"] = x.diff(60)

        f[f"{c}_m120"] = (
            x.rolling(120, min_periods=1).mean()
        )

        f[f"{c}_s120"] = (
            x.rolling(120, min_periods=2).std()
        )

    return f.fillna(0)[FEATURES]


def predict_classification(raw: pd.DataFrame) -> dict:
    """
    Predict the class for the latest reading.
    """

    if len(raw) < 120:
        raise ValueError(
            "At least 120 readings are required for classification."
        )

    X = build_features(raw)

    probabilities = model.predict_proba(X)

    latest_probabilities = probabilities[-1]

    predicted_id = int(
        model.classes_[latest_probabilities.argmax()]
    )

    return {
        "predicted_class": NAMES[predicted_id],
        "confidence": float(latest_probabilities.max())
    }
