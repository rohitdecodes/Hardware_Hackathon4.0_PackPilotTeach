from __future__ import annotations

from pydantic import BaseModel, Field


class ConnectRequest(BaseModel):
    mode: str = "simulator"
    scenario: str = "normal"
    port: str | None = None
    baud: int | None = Field(default=None, gt=0)


class ProductCreate(BaseModel):
    name: str = Field(min_length=1)
    sku: str = Field(min_length=1)
    ring_id: str = ""
    profile: dict = {}


class ProductUpdate(BaseModel):
    name: str | None = None
    sku: str | None = None
    ring_id: str | None = None
    profile: dict | None = None
    active: bool | None = None


class CommissionRequest(BaseModel):
    technician: str = Field(min_length=1)
    evidence_note: str = Field(min_length=1)
    confirmed: bool = False


class BatchStartRequest(BaseModel):
    product_id: int = Field(gt=0)
    target: int = Field(gt=0, le=10000)
    lot_number: str | None = None
    gate_open_confirmed: bool = False
    scenario: str = "normal"


class JogRequest(BaseModel):
    pockets: int = Field(ge=-8, le=8)


class DiagRequest(BaseModel):
    on: bool
