"""Hardware catalogue. Boards are components with category 'board' (see docs/DECISIONS.md)."""

import uuid
from datetime import date, datetime
from decimal import Decimal
from typing import Any

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    Computed,
    Date,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    Numeric,
    String,
    Text,
    func,
    text,
)
from sqlalchemy import UniqueConstraint as Unique
from sqlalchemy.dialects.postgresql import JSONB, TSVECTOR
from sqlalchemy.orm import Mapped, deferred, mapped_column, relationship

from app.models.base import Base, TimestampMixin


class Component(TimestampMixin, Base):
    __tablename__ = "components"
    __table_args__ = (
        CheckConstraint(
            "verification_status IN ('verified_manufacturer', 'verified_datasheet', "
            "'community', 'pending_review', 'incomplete', 'deprecated')",
            name="verification_status",
        ),
        CheckConstraint(
            "simulation_support IN ('not_evaluated', 'supported', 'unsupported')",
            name="simulation_support",
        ),
        CheckConstraint(
            "asset_status IN ('official', 'verified_recreated', 'approximate', 'not_available')",
            name="asset_status",
        ),
        Index("ix_components_search", "search_vector", postgresql_using="gin"),
        Index("ix_components_voltage", "operating_v_min", "operating_v_max"),
        Index(
            "uq_components_maker_model_revision",
            "manufacturer_id",
            "model",
            "revision",
            unique=True,
            postgresql_where=text("manufacturer_id IS NOT NULL"),
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    slug: Mapped[str] = mapped_column(String(80), unique=True)
    category: Mapped[str] = mapped_column(String(40), index=True)
    manufacturer: Mapped[str | None] = mapped_column(String(120))
    model: Mapped[str] = mapped_column(String(120))
    name: Mapped[str] = mapped_column(String(160))
    description: Mapped[str] = mapped_column(Text)
    length_mm: Mapped[Decimal | None] = mapped_column(Numeric(8, 2))
    width_mm: Mapped[Decimal | None] = mapped_column(Numeric(8, 2))
    height_mm: Mapped[Decimal | None] = mapped_column(Numeric(8, 2))
    verification_status: Mapped[str] = mapped_column(String(24), default="pending_review")
    verification_notes: Mapped[str] = mapped_column(Text, default="")
    last_verified_on: Mapped[date | None] = mapped_column(Date)
    contributor: Mapped[str | None] = mapped_column(String(120))
    # Simulator support is tracked separately from physical availability.
    simulation_support: Mapped[str] = mapped_column(String(16), default="not_evaluated")
    # False for bare ICs that cannot be wired into a project as listed.
    buildable: Mapped[bool] = mapped_column(Boolean, default=True, server_default="true")
    # Set only for images verified to show this product under a reusable licence.
    image_url: Mapped[str | None] = mapped_column(String(2048))
    image_credit: Mapped[str | None] = mapped_column(String(255))
    image_license: Mapped[str | None] = mapped_column(String(64))
    image_source_url: Mapped[str | None] = mapped_column(String(2048))
    # A realistic GLB of this product, served by the frontend. Details live beside the file.
    model_url: Mapped[str | None] = mapped_column(String(2048))

    manufacturer_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("manufacturers.id", ondelete="SET NULL"), index=True
    )
    category_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("hardware_categories.id", ondelete="SET NULL"), index=True
    )
    family: Mapped[str | None] = mapped_column(String(60), index=True)
    architecture: Mapped[str | None] = mapped_column(String(40), index=True)
    product_status: Mapped[str] = mapped_column(String(16), default="unknown")
    revision: Mapped[str] = mapped_column(String(40), default="")
    sku: Mapped[str | None] = mapped_column(String(60))
    published_on: Mapped[date | None] = mapped_column(Date)
    # Identifies the record in its import source, so re-importing updates instead of duplicating.
    external_key: Mapped[str | None] = mapped_column(String(160), unique=True)
    content_hash: Mapped[str | None] = mapped_column(String(64))
    interfaces_text: Mapped[str] = mapped_column(String(255), default="")
    operating_v_min: Mapped[Decimal | None] = mapped_column(Numeric(8, 3))
    operating_v_max: Mapped[Decimal | None] = mapped_column(Numeric(8, 3))
    gpio_count: Mapped[int | None] = mapped_column(Integer, index=True)
    highlights: Mapped[list[str]] = mapped_column(JSONB, default=list)
    # True only with verified pins, the minimum for the circuit editor and the AI to use a part.
    engineering_ready: Mapped[bool] = mapped_column(Boolean, default=False, index=True)
    has_datasheet: Mapped[bool] = mapped_column(Boolean, default=False)
    has_cad: Mapped[bool] = mapped_column(Boolean, default=False)
    has_docs: Mapped[bool] = mapped_column(Boolean, default=False)
    # Outline, mounting holes and pad positions. Null means none is recorded for this product.
    mechanical: Mapped[dict[str, Any] | None] = mapped_column(JSONB)
    asset_status: Mapped[str] = mapped_column(String(24), default="not_available")
    search_vector: Mapped[Any] = deferred(
        mapped_column(
            TSVECTOR,
            Computed(
                "to_tsvector('simple'::regconfig, coalesce(name, '') || ' ' || coalesce(model, '') "
                "|| ' ' || coalesce(manufacturer, '') || ' ' || coalesce(category, '') || ' ' || "
                "coalesce(family, '') || ' ' || coalesce(sku, '') || ' ' || "
                "coalesce(interfaces_text, '') || ' ' || coalesce(description, ''))",
                persisted=True,
            ),
        )
    )

    @property
    def datasheet_url(self) -> str | None:
        for asset in self.assets:
            if asset.kind == "datasheet":
                return asset.url
        return next((s.url for s in self.sources if s.key == "datasheet"), None)

    interfaces: Mapped[list["ComponentInterface"]] = relationship(cascade="all, delete-orphan")
    assets: Mapped[list["ComponentAsset"]] = relationship(cascade="all, delete-orphan")
    software: Mapped[list["ComponentSoftware"]] = relationship(cascade="all, delete-orphan")
    sources: Mapped[list["ComponentSource"]] = relationship(
        back_populates="component", cascade="all, delete-orphan", order_by="ComponentSource.key"
    )
    specifications: Mapped[list["ComponentSpecification"]] = relationship(
        back_populates="component",
        cascade="all, delete-orphan",
        order_by="ComponentSpecification.position",
    )
    pins: Mapped[list["ComponentPin"]] = relationship(
        back_populates="component", cascade="all, delete-orphan", order_by="ComponentPin.position"
    )


class ComponentSource(Base):
    __tablename__ = "component_sources"
    __table_args__ = (Unique("component_id", "key"),)

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    component_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("components.id", ondelete="CASCADE"), index=True
    )
    key: Mapped[str] = mapped_column(String(32))
    title: Mapped[str] = mapped_column(String(255))
    url: Mapped[str] = mapped_column(String(2048))
    license: Mapped[str | None] = mapped_column(String(64))
    retrieved_on: Mapped[date | None] = mapped_column(Date)

    component: Mapped[Component] = relationship(back_populates="sources")


class ComponentSpecification(Base):
    """One specification value, traceable to the document it was read from."""

    __tablename__ = "component_specifications"
    __table_args__ = (Unique("component_id", "key"),)

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    component_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("components.id", ondelete="CASCADE"), index=True
    )
    source_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("component_sources.id", ondelete="RESTRICT"), index=True
    )
    position: Mapped[int] = mapped_column(Integer)
    key: Mapped[str] = mapped_column(String(64))
    label: Mapped[str] = mapped_column(String(120))
    value: Mapped[str] = mapped_column(String(255))
    # Machine-readable bounds for later electrical validation; null when not numeric.
    numeric_min: Mapped[Decimal | None] = mapped_column(Numeric(14, 4))
    numeric_max: Mapped[Decimal | None] = mapped_column(Numeric(14, 4))
    unit: Mapped[str | None] = mapped_column(String(16))

    component: Mapped[Component] = relationship(back_populates="specifications")
    source: Mapped[ComponentSource] = relationship()


class ComponentPin(Base):
    __tablename__ = "component_pins"
    __table_args__ = (Unique("component_id", "name"),)

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    component_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("components.id", ondelete="CASCADE"), index=True
    )
    source_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("component_sources.id", ondelete="RESTRICT")
    )
    position: Mapped[int] = mapped_column(Integer)
    name: Mapped[str] = mapped_column(String(40))
    function: Mapped[str] = mapped_column(String(160))
    # power, ground, digital, analog, i2c_sda, i2c_scl, spi_sck, spi_mosi or spi_miso.
    kind: Mapped[str | None] = mapped_column(String(16))
    optional: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false")
    # Null means the source doesn't say, which is different from False.
    gpio: Mapped[int | None] = mapped_column(Integer)
    direction: Mapped[str | None] = mapped_column(String(16))
    adc: Mapped[bool | None] = mapped_column(Boolean)
    pwm: Mapped[bool | None] = mapped_column(Boolean)
    interrupt: Mapped[bool | None] = mapped_column(Boolean)
    restrictions: Mapped[str | None] = mapped_column(Text)

    component: Mapped[Component] = relationship(back_populates="pins")


class Manufacturer(Base):
    __tablename__ = "manufacturers"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    slug: Mapped[str] = mapped_column(String(80), unique=True)
    name: Mapped[str] = mapped_column(String(120))
    website: Mapped[str | None] = mapped_column(String(2048))


class HardwareCategory(Base):
    __tablename__ = "hardware_categories"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    slug: Mapped[str] = mapped_column(String(60), unique=True)
    name: Mapped[str] = mapped_column(String(120))
    parent_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("hardware_categories.id", ondelete="CASCADE"), index=True
    )
    position: Mapped[int] = mapped_column(Integer, default=0)


class ComponentInterface(Base):
    __tablename__ = "component_interfaces"

    component_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("components.id", ondelete="CASCADE"), primary_key=True
    )
    interface: Mapped[str] = mapped_column(String(24), primary_key=True, index=True)


class ComponentAsset(Base):
    """A link to a datasheet, pinout, schematic or CAD file. Files themselves aren't copied."""

    __tablename__ = "component_assets"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    component_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("components.id", ondelete="CASCADE"), index=True
    )
    kind: Mapped[str] = mapped_column(String(24))
    title: Mapped[str] = mapped_column(String(255))
    url: Mapped[str] = mapped_column(String(2048))
    license: Mapped[str | None] = mapped_column(String(64))


class ComponentSoftware(Base):
    __tablename__ = "component_software"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    component_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("components.id", ondelete="CASCADE"), index=True
    )
    kind: Mapped[str] = mapped_column(String(24))
    name: Mapped[str] = mapped_column(String(120))
    version: Mapped[str | None] = mapped_column(String(40))


class ImportRun(Base):
    __tablename__ = "hardware_import_runs"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    source: Mapped[str] = mapped_column(String(60), index=True)
    license: Mapped[str] = mapped_column(String(64))
    status: Mapped[str] = mapped_column(String(16))
    created: Mapped[int] = mapped_column(Integer, default=0)
    updated: Mapped[int] = mapped_column(Integer, default=0)
    unchanged: Mapped[int] = mapped_column(Integer, default=0)
    rejected: Mapped[int] = mapped_column(Integer, default=0)
    errors: Mapped[list[str]] = mapped_column(JSONB, default=list)
    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class HardwareSubmission(Base):
    """Community data. Nothing here is trusted until a reviewer has accepted it."""

    __tablename__ = "hardware_submissions"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), index=True
    )
    kind: Mapped[str] = mapped_column(String(24))
    component_slug: Mapped[str | None] = mapped_column(String(80))
    title: Mapped[str] = mapped_column(String(160))
    details: Mapped[str] = mapped_column(Text)
    source_url: Mapped[str] = mapped_column(String(2048))
    payload: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict)
    status: Mapped[str] = mapped_column(String(16), default="pending", index=True)
    reviewer_note: Mapped[str] = mapped_column(Text, default="")
    reviewed_by_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL")
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    reviewed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
