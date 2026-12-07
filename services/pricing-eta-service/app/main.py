import math
from typing import Optional
import numpy as np
from fastapi import FastAPI
from pydantic import BaseModel, Field
from sklearn.linear_model import LinearRegression

app = FastAPI(title="Pricing & ETA Engine", version="1.0.0")


class PricingRequest(BaseModel):
    restaurantLat: float
    restaurantLng: float
    deliveryLat: float
    deliveryLng: float
    subtotal: float = Field(ge=0)
    itemCount: int = Field(default=1, ge=1)
    prepTimeMinutes: int = Field(default=15, ge=1)


class PricingResponse(BaseModel):
    distanceKm: float
    surgeMultiplier: float
    deliveryFee: float
    etaMinutes: int
    totalAmount: float
    activeDemand: int


class DemandRequest(BaseModel):
    activeDemand: int = Field(ge=0, le=500)


# Simulated real-time active demand counter (can be adjusted via /api/pricing/demand)
_state = {"active_demand": 12}


def _train_eta_model() -> LinearRegression:
    rng = np.random.default_rng(42)
    n_samples = 400
    distances = rng.uniform(0.5, 18.0, n_samples)
    prep_times = rng.uniform(8.0, 35.0, n_samples)
    demands = rng.uniform(1.0, 60.0, n_samples)
    item_counts = rng.integers(1, 10, n_samples)

    # Realistic ETA formula with noise: prep + travel (~3.2 min/km) + traffic/demand + pickup overhead
    etas = (
        5.0
        + 0.85 * prep_times
        + 3.2 * distances
        + 0.25 * demands
        + 0.6 * item_counts
        + rng.normal(0, 1.5, n_samples)
    )
    X = np.column_stack([distances, prep_times, demands, item_counts])
    model = LinearRegression()
    model.fit(X, etas)
    return model


eta_model = _train_eta_model()


def haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    r = 6371.0
    phi1, phi2 = math.radians(lat1), math.radians(lat2)
    d_phi = math.radians(lat2 - lat1)
    d_lambda = math.radians(lon2 - lon1)
    a = math.sin(d_phi / 2) ** 2 + math.cos(phi1) * math.cos(phi2) * math.sin(d_lambda / 2) ** 2
    return r * 2 * math.atan2(math.sqrt(a), math.sqrt(1 - a))


def compute_surge(active_demand: int) -> float:
    if active_demand <= 15:
        return 1.0
    if active_demand <= 30:
        return 1.25
    if active_demand <= 50:
        return 1.5
    return 1.85


@app.get("/health")
def health():
    return {"status": "UP", "service": "pricing-eta-service"}


@app.get("/api/pricing/demand")
def get_demand():
    return {
        "activeDemand": _state["active_demand"],
        "surgeMultiplier": compute_surge(_state["active_demand"]),
    }


@app.post("/api/pricing/demand")
def set_demand(req: DemandRequest):
    _state["active_demand"] = req.activeDemand
    return {
        "activeDemand": _state["active_demand"],
        "surgeMultiplier": compute_surge(_state["active_demand"]),
    }


@app.post("/api/pricing/calculate", response_model=PricingResponse)
def calculate_pricing(req: PricingRequest):
    distance_km = max(
        0.3,
        round(haversine_km(req.restaurantLat, req.restaurantLng, req.deliveryLat, req.deliveryLng), 2),
    )
    active_demand = _state["active_demand"]
    surge_multiplier = compute_surge(active_demand)

    base_fee = 2.49
    per_km_fee = 0.85
    delivery_fee = round((base_fee + distance_km * per_km_fee) * surge_multiplier, 2)

    features = np.array([[distance_km, float(req.prepTimeMinutes), float(active_demand), float(req.itemCount)]])
    predicted_eta = float(eta_model.predict(features)[0])
    eta_minutes = max(10, int(round(predicted_eta)))

    total_amount = round(req.subtotal + delivery_fee, 2)

    return PricingResponse(
        distanceKm=distance_km,
        surgeMultiplier=surge_multiplier,
        deliveryFee=delivery_fee,
        etaMinutes=eta_minutes,
        totalAmount=total_amount,
        activeDemand=active_demand,
    )
