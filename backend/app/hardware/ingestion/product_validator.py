"""Rejects records that would mislead. A product may be sparse, but it can't be unsourced."""

import re
from typing import TYPE_CHECKING
from urllib.parse import urlparse

if TYPE_CHECKING:
    from app.hardware.ingestion.base_importer import RawProduct

_SLUG = re.compile(r"^[a-z0-9][a-z0-9-]{0,79}$")
STATUSES = {
    "verified_manufacturer",
    "verified_datasheet",
    "community",
    "pending_review",
    "incomplete",
    "deprecated",
}
_VOLTAGE_LIMIT = 1000.0


def problems_with(product: "RawProduct") -> list[str]:
    problems: list[str] = []
    if not _SLUG.match(product.slug):
        problems.append("invalid slug")
    if not product.manufacturer.strip() or not product.model.strip() or not product.name.strip():
        problems.append("missing manufacturer, model or name")
    if urlparse(product.source_url).scheme != "https":
        problems.append("source must be an https URL")
    if not product.source_license.strip():
        problems.append("source has no licence")
    if product.verification_status not in STATUSES:
        problems.append("unknown verification status")
    for asset in product.assets:
        if urlparse(asset.url).scheme != "https":
            problems.append(f"asset {asset.title} is not https")
    low, high = product.voltage_min, product.voltage_max
    if low is not None and not 0 <= low <= _VOLTAGE_LIMIT:
        problems.append("voltage out of range")
    if low is not None and high is not None and low > high:
        problems.append("voltage range is reversed")
    for size in (product.length_mm, product.width_mm, product.height_mm):
        if size is not None and not 0 < size < 5000:
            problems.append("dimension out of range")
    return problems
