"""The starting enclosure for a project. Every size stays automatic until someone changes it."""

from app.schemas.project_spec import EnclosureConfig, ProjectSpec


def with_default_enclosure(spec: ProjectSpec) -> ProjectSpec:
    if spec.enclosure is not None:
        return spec
    return spec.model_copy(update={"enclosure": EnclosureConfig()})
