
from pydantic import BaseModel, Field
from typing import List


class SensorReading(BaseModel):
    temperature: float = Field(alias="Temperature[C]")
    humidity: float = Field(alias="Humidity[%]")
    tvoc: float = Field(alias="TVOC[ppb]")
    eco2: float = Field(alias="eCO2[ppm]")
    raw_h2: float = Field(alias="Raw H2")
    raw_ethanol: float = Field(alias="Raw Ethanol")
    pressure: float = Field(alias="Pressure[hPa]")
    pm1: float = Field(alias="PM1.0")
    pm25: float = Field(alias="PM2.5")
    nc05: float = Field(alias="NC0.5")
    nc10: float = Field(alias="NC1.0")
    nc25: float = Field(alias="NC2.5")

    def to_dict(self):
        return {
            "Temperature[C]": self.temperature,
            "Humidity[%]": self.humidity,
            "TVOC[ppb]": self.tvoc,
            "eCO2[ppm]": self.eco2,
            "Raw H2": self.raw_h2,
            "Raw Ethanol": self.raw_ethanol,
            "Pressure[hPa]": self.pressure,
            "PM1.0": self.pm1,
            "PM2.5": self.pm25,
            "NC0.5": self.nc05,
            "NC1.0": self.nc10,
            "NC2.5": self.nc25
        }


class PredictionRequest(BaseModel):
    readings: List[SensorReading] = Field(
        min_length=1,
        description="Sensor readings ordered from oldest to newest"
    )


class ClassificationResponse(BaseModel):
    predicted_class: str
    confidence: float


class RegressionResponse(BaseModel):
    predicted_seconds: float
    unit: str = "seconds"


class CombinedPredictionResponse(BaseModel):
    classification: ClassificationResponse
    regression: RegressionResponse
