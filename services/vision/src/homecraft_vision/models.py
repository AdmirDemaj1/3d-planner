"""Result of floor plan recognition. Coordinates are pixels of the processed image (x right,
y down), which is returned with the result so overlays line up exactly. Conversion to
millimetres happens only after calibration, in packages/geometry (`planFromPixels`)."""

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field
from pydantic.alias_generators import to_camel

RoomType = Literal[
    "living",
    "bedroom",
    "kids",
    "kitchen",
    "dining",
    "bathroom",
    "office",
    "hallway",
    "balcony",
    "storage",
    "laundry",
    "outdoor",
    "other",
]
DoorSwing = Literal["in-left", "in-right", "out-left", "out-right", "sliding", "none"]
Point = tuple[float, float]


class CamelModel(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)


class RecognizedWall(CamelModel):
    id: str
    a: Point
    b: Point
    thickness_px: float
    confidence: float = Field(ge=0, le=1)


class RecognizedOpening(CamelModel):
    id: str
    wall_id: str
    type: Literal["door", "window"]
    offset_px: float
    width_px: float
    swing: DoorSwing | None = None
    confidence: float = Field(ge=0, le=1)


class RecognizedRoom(CamelModel):
    id: str
    polygon: list[Point]
    type: RoomType = "other"
    name: str | None = None
    confidence: float = Field(ge=0, le=1)


class DimensionReading(CamelModel):
    text: str
    value_mm: int
    a: Point
    b: Point
    # Measured length after snapping the ends to walls, and the scale it implies.
    length_px: float | None = None
    mm_per_px: float | None = None


class ScaleEstimate(CamelModel):
    mm_per_px: float
    source: Literal["dimension_text"]
    confidence: float = Field(ge=0, le=1)
    samples: int


class LlmUsage(CamelModel):
    model: str
    input_tokens: int
    output_tokens: int
    cost_usd: float


class RecognizedPlan(CamelModel):
    image_width: int
    image_height: int
    image_png_base64: str
    wall_thickness_px: float
    walls: list[RecognizedWall]
    openings: list[RecognizedOpening]
    rooms: list[RecognizedRoom]
    dimensions: list[DimensionReading]
    scale: ScaleEstimate | None
    warnings: list[str]
    llm: LlmUsage | None = None
    # 2×3 affine matrix mapping pixels of the uploaded image to pixels of `image_png_base64`.
    source_transform: list[list[float]]
