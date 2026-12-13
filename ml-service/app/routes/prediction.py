
from fastapi import APIRouter, HTTPException

import pandas as pd

from app.schemas import (
    PredictionRequest,
    ClassificationResponse
)

from app.services.classifier import predict_classification


router = APIRouter()


# Seconds-to-fire is gone on purpose. fire_time_model.joblib was saved without
# being fitted, so every call ended in a 500 ("Pipeline is not fitted yet").
# Sniffy dropped the same estimate for the same reason: neither the source file
# nor the replays carry verified ignition times. 410 says "this endpoint is gone
# for good", which is what a client should see instead of a 500.
SECONDS_TO_FIRE_GONE = (
    "Seconds-to-fire is not served. The time model was never trained, so there is "
    "no verified estimate to return, and this endpoint is gone on purpose (410), "
    "the same way the reference Sniffy API drops it. Use POST /api/classify for "
    "the stage (stage_id 0..3, Fire = 3)."
)


def readings_to_dataframe(request: PredictionRequest):
    return pd.DataFrame([
        reading.to_dict()
        for reading in request.readings
    ])


@router.post(
    "/classify",
    response_model=ClassificationResponse
)
def classify(request: PredictionRequest):

    try:
        raw = readings_to_dataframe(request)

        result = predict_classification(raw)

        return result

    except ValueError as e:
        raise HTTPException(
            status_code=400,
            detail=str(e)
        )


@router.post(
    "/predict",
    response_model=ClassificationResponse
)
def predict(request: PredictionRequest):
    """Same answer as /classify, kept for older clients.

    The regression half is no longer returned; see /predict-time.
    """

    return classify(request)


@router.post("/predict-time")
@router.post("/regression")
def predict_remaining_time():
    """Always 410: the seconds-to-fire model was never trained."""

    raise HTTPException(
        status_code=410,
        detail=SECONDS_TO_FIRE_GONE
    )
