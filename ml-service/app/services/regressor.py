
import joblib
import pandas as pd

from pathlib import Path


MODEL_PATH = (
    Path(__file__).resolve().parents[2]
    / "model"
    / "fire_time_model.joblib"
)

model = joblib.load(MODEL_PATH)


SENSOR_COLS = [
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


def predict_time(raw: pd.DataFrame) -> dict:
    """
    Predict seconds remaining until Fire Alarm onset.
    Uses the latest sensor reading.
    """

    latest_reading = raw[SENSOR_COLS].iloc[[-1]]

    predicted_seconds = float(
        model.predict(latest_reading)[0]
    )

    return {
        "predicted_seconds": round(predicted_seconds, 2),
        "unit": "seconds"
    }
