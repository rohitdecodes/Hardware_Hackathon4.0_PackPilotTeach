from __future__ import annotations

import json

from fastapi import APIRouter, HTTPException, Request

from app.db.models import Product
from app.schemas.api import (
    BatchStartRequest, CommissionRequest, ConnectRequest, DiagRequest, JogRequest, ProductCreate, ProductUpdate,
)
from app.services.device import HardwareNotAvailableInPhase1

router = APIRouter(prefix="/api")


def svc(req: Request):
    return req.app.state.service


def err(e: Exception) -> HTTPException:
    if isinstance(e, LookupError):
        return HTTPException(404, str(e))
    if isinstance(e, HardwareNotAvailableInPhase1):
        return HTTPException(501, {"code": e.code, "detail": str(e)})
    if isinstance(e, ValueError):
        return HTTPException(422, str(e))
    return HTTPException(409, str(e))


@router.get("/health")
def health(req: Request):
    try:
        svc(req).list_products()
        db = "ok"
    except Exception:
        db = "error"
    return {"status": "ok", "version": "0.1.0", "database": db, "phase": 2,
            "device_sources": ["simulator", "hardware"], "hardware": "serial"}


@router.get("/device")
def device(req: Request):
    return svc(req).snapshot()


@router.get("/device/ports")
def device_ports(req: Request):
    from app.services.pyserial_stream import list_serial_ports

    return {"ports": list_serial_ports()}


@router.post("/device/connect")
async def connect(req: Request, body: ConnectRequest):
    try:
        return await svc(req).connect(body.mode, body.scenario, port=body.port, baud=body.baud)
    except Exception as e:
        raise err(e) from e


@router.post("/device/disconnect")
async def disconnect(req: Request):
    return await svc(req).disconnect()


@router.post("/device/home")
async def home(req: Request):
    try:
        return await svc(req).home()
    except Exception as e:
        raise err(e) from e


@router.post("/device/reset")
async def reset(req: Request):
    try:
        return await svc(req).reset()
    except Exception as e:
        raise err(e) from e


@router.post("/device/jog")
async def jog(req: Request, body: JogRequest):
    try:
        return await svc(req).jog(body.pockets)
    except Exception as e:
        raise err(e) from e


@router.post("/device/diag")
async def diag(req: Request, body: DiagRequest):
    try:
        return await svc(req).set_diag(body.on)
    except Exception as e:
        raise err(e) from e


@router.post("/products/{product_id}/apply")
async def apply_profile(req: Request, product_id: int):
    """Send the product's machine parameters to the connected device (commissioning)."""
    try:
        return await svc(req).apply_profile(product_id)
    except Exception as e:
        raise err(e) from e


@router.post("/device/purge")
async def purge(req: Request):
    try:
        return await svc(req).purge()
    except Exception as e:
        raise err(e) from e


@router.get("/device/diagnostics")
def device_diagnostics(req: Request):
    return svc(req).diagnostics()


@router.get("/products")
def products(req: Request):
    return svc(req).list_products()


@router.post("/products/{product_id}/commission")
def commission_product(req: Request, product_id: int, body: CommissionRequest):
    try:
        return svc(req).commission_product(product_id, body.technician, body.evidence_note, body.confirmed)
    except Exception as e:
        raise err(e) from e


@router.post("/products", status_code=201)
def create_product(req: Request, body: ProductCreate):
    s = svc(req)
    with s.Session() as db:
        from sqlalchemy import select

        if db.scalar(select(Product).where(Product.sku == body.sku)) is not None:
            raise HTTPException(409, "sku_already_exists")
        p = Product(name=body.name, sku=body.sku, ring_id=body.ring_id, profile_version=1,
                    profile_json=json.dumps(body.profile), calibration_status="SIMULATION_ONLY", active=True)
        db.add(p)
        db.commit()
        db.refresh(p)
        from app.services.app_service import product_dict
        return product_dict(p)


@router.get("/products/{product_id}")
def get_product(req: Request, product_id: int):
    s = svc(req)
    with s.Session() as db:
        p = db.get(Product, product_id)
        if p is None:
            raise HTTPException(404, "product_not_found")
        from app.services.app_service import product_dict
        return product_dict(p)


@router.put("/products/{product_id}")
def update_product(req: Request, product_id: int, body: ProductUpdate):
    s = svc(req)
    # Prevent unsafe editing while a batch is active
    if s.device_state in ("RUNNING", "GATE_CLOSE_REQUIRED", "DRAIN_FINAL_ITEM"):
        raise HTTPException(409, "cannot_edit_product_during_active_batch")
    with s.Session() as db:
        p = db.get(Product, product_id)
        if p is None:
            raise HTTPException(404, "product_not_found")
        if body.name is not None:
            p.name = body.name
        if body.sku is not None:
            p.sku = body.sku
        if body.active is not None:
            p.active = body.active
        # New version on every profile save; READY never survives a calibration-affecting change.
        from app.services.profile_versioning import apply_profile_update
        apply_profile_update(p, profile=body.profile, ring_id=body.ring_id, device=s.device_identity())
        db.commit()
        db.refresh(p)
        from app.services.app_service import product_dict
        return product_dict(p)


@router.post("/batches/start", status_code=201)
def start_batch(req: Request, body: BatchStartRequest):
    """Create a batch draft. Device start happens via gate-open-confirm + begin,
    or immediately when gate_open_confirmed=true is supplied."""
    try:
        b = svc(req).create_batch(body.product_id, body.target, body.lot_number, body.gate_open_confirmed, body.scenario)
        from app.services.app_service import batch_dict
        return batch_dict(b)
    except Exception as e:
        raise err(e) from e


@router.post("/batches/{batch_id}/begin")
async def begin_batch(req: Request, batch_id: int):
    try:
        return await svc(req).begin_batch(batch_id)
    except Exception as e:
        raise err(e) from e


@router.post("/batches/{batch_id}/gate-open-confirm")
async def gate_open(req: Request, batch_id: int):
    try:
        return await svc(req).gate_open_confirm(batch_id)
    except Exception as e:
        raise err(e) from e


@router.post("/batches/{batch_id}/gate-closed-confirm")
async def gate_closed(req: Request, batch_id: int):
    try:
        return await svc(req).gate_closed_confirm(batch_id)
    except Exception as e:
        raise err(e) from e


@router.post("/batches/{batch_id}/stop")
async def stop_batch(req: Request, batch_id: int):
    try:
        return await svc(req).stop_batch(batch_id)
    except Exception as e:
        raise err(e) from e


@router.post("/batches/{batch_id}/resume")
async def resume_batch(req: Request, batch_id: int):
    try:
        return await svc(req).resume_batch(batch_id)
    except Exception as e:
        raise err(e) from e


@router.get("/batches")
def list_batches(req: Request, limit: int = 20, offset: int = 0, source: str | None = None,
                 execution_status: str | None = None, quality_status: str | None = None,
                 product_id: int | None = None, sku: str | None = None):
    return svc(req).list_batches(limit=limit, offset=offset, source=source,
                                 execution_status=execution_status, quality_status=quality_status,
                                 product_id=product_id, sku=sku)


@router.get("/batches/summary")
def batch_summary(req: Request):
    return svc(req).summary()


@router.get("/batches/{batch_id}")
def get_batch(req: Request, batch_id: int):
    try:
        return svc(req).get_batch(batch_id)
    except Exception as e:
        raise err(e) from e


@router.get("/analytics")
def analytics(req: Request):
    return svc(req).analytics()


@router.get("/batches/{batch_id}/export")
def batch_export(req: Request, batch_id: int, kind: str = "batch"):
    from fastapi.responses import PlainTextResponse

    from app.services.reports import batch_csv, fault_csv, item_csv

    try:
        data = svc(req).export_data(batch_id)
    except Exception as e:
        raise err(e) from e
    if kind == "items":
        text, name = item_csv(data["cycles"]), "items.csv"
    elif kind == "faults":
        text, name = fault_csv(data["faults"]), "faults.csv"
    else:
        text, name = batch_csv([data["batch"]]), "batch.csv"
    return PlainTextResponse(text, media_type="text/csv",
                             headers={"Content-Disposition": f'attachment; filename="{name}"'})


@router.get("/batches/{batch_id}/certificate")
def batch_certificate(req: Request, batch_id: int):
    from fastapi.responses import HTMLResponse

    from app.services.reports import certificate_html

    try:
        data = svc(req).export_data(batch_id)
    except Exception as e:
        raise err(e) from e
    return HTMLResponse(certificate_html(data["batch"], data["cycles"], data["faults"]))


@router.get("/batches/{batch_id}/events")
def batch_events(req: Request, batch_id: int):
    try:
        return svc(req).batch_events(batch_id)
    except Exception as e:
        raise err(e) from e
