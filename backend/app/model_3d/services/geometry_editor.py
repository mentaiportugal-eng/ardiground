"""Applies an AI change plan to the parametric model. Only data changes here; geometry follows."""

import re

from app.ai.schemas.assistant import PlanEnclosure, PlanFeature
from app.schemas.project_spec import ComponentOverride, EnclosureConfig, FacePick, ModelFeature


def _feature_id(existing: set[str], base: str) -> str:
    stem = re.sub(r"[^a-zA-Z0-9_-]", "", base)[:30] or "feature"
    if not stem[0].isalpha():
        stem = f"f{stem}"
    candidate, n = stem, 1
    while candidate in existing:
        n += 1
        candidate = f"{stem}{n}"
    return candidate


def _feature(plan: PlanFeature, existing: set[str]) -> ModelFeature:
    return ModelFeature(
        id=_feature_id(existing, plan.name.replace(" ", "")),
        name=plan.name[:120] or plan.kind,
        kind=plan.kind,
        body=plan.body,
        operation=plan.operation,
        shape=plan.shape,
        position=tuple(plan.position),
        rotation=tuple(plan.rotation),
        size=tuple(plan.size),
        opening_kind=plan.opening_kind,
        component=plan.component,
        face=FacePick(point=tuple(plan.face_point), normal=tuple(plan.face_normal))
        if plan.face_point and plan.face_normal
        else None,
        distance=plan.distance or 0.0,
        inset=plan.inset or 0.0,
    )


def apply_enclosure_plan(current: EnclosureConfig, plan: PlanEnclosure) -> EnclosureConfig:
    data = current.model_dump()
    patch = plan.model_dump(
        exclude_none=True,
        exclude={"add_features", "remove_feature_ids", "connector_faces"},
    )
    colours = {
        key.removesuffix("_color"): patch.pop(key)
        for key in ("case_color", "button_color", "display_frame_color", "accent_color")
        if key in patch
    }
    data["colors"] = {**data["colors"], **colours}
    data.update(patch)

    removed = set(plan.remove_feature_ids or [])
    features = [f for f in current.features if f.id not in removed]
    ids = {f.id for f in features}
    for item in plan.add_features or []:
        feature = _feature(item, ids)
        ids.add(feature.id)
        features.append(feature)
    data["features"] = [f.model_dump() for f in features]

    overrides = {o.key: o for o in current.overrides}
    for connector in plan.connector_faces or []:
        existing = overrides.get(connector.component) or ComponentOverride(key=connector.component)
        overrides[connector.component] = existing.model_copy(
            update={"connector_face": connector.face}
        )
    data["overrides"] = [o.model_dump() for o in overrides.values()]
    return EnclosureConfig.model_validate(data)
