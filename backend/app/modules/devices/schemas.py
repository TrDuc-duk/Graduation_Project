"""Dạng request của API Admin thiết bị (backend_design 11.8, 14.4): chỉ khai báo trường được sửa, trường lạ bị
từ chối; vĩ độ và kinh độ phải đi cùng nhau.
"""

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

Environment = Literal["outdoor", "roadside", "indoor", "other"]
PowerSource = Literal["battery", "external", "unknown"]


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")
    _NOT_NULL: tuple[str, ...] = ()  # trường không được gửi null (cột NOT NULL)

    @model_validator(mode="after")
    def _not_null(self):
        bad = [k for k in self._NOT_NULL if k in self.model_fields_set and getattr(self, k) is None]
        if bad:
            raise ValueError(f"Không được để trống: {', '.join(bad)}")
        return self


class _Position(_Strict):
    latitude: float | None = Field(None, ge=-90, le=90)
    longitude: float | None = Field(None, ge=-180, le=180)

    @model_validator(mode="after")
    def _pair(self):
        if (self.latitude is None) != (self.longitude is None):
            raise ValueError("latitude và longitude phải đi cùng nhau")
        return self

    def position_set(self) -> bool:
        """Request có gửi tọa độ (kể cả gửi null để xóa tọa độ)."""
        return bool({"latitude", "longitude"} & self.model_fields_set)


class NodeInfo(_Position):
    """Thông tin trạm sửa được."""

    _NOT_NULL = ("name", "environment", "power_source", "interval_locked", "is_public", "forecast_enabled")

    name: str | None = Field(None, min_length=1, max_length=100)
    district: str | None = Field(None, max_length=100)
    address: str | None = Field(None, max_length=200)
    environment: Environment | None = None
    power_source: PowerSource | None = None
    expected_interval_s: int | None = Field(None, ge=5, le=86400)
    interval_locked: bool | None = None
    offline_after_s: int | None = Field(None, gt=0, le=7 * 86400)
    is_public: bool | None = None
    forecast_enabled: bool | None = None

    def fields(self) -> dict:
        """Các trường thông tin đã gửi (không gồm tọa độ)."""
        return {k: v for k, v in self.model_dump(exclude_unset=True).items() if k not in ("latitude", "longitude")}


class NodeCreateIn(NodeInfo):
    name: str = Field(min_length=1, max_length=100)
    lora_addr: int = Field(ge=1, le=255)
    lora_network_id: int | None = None  # bỏ trống = mạng 'default'


class NodeApproveIn(NodeInfo):
    name: str = Field(min_length=1, max_length=100)


class SensorPatchIn(_Strict):
    _NOT_NULL = ("enabled",)
    enabled: bool | None = None
    note: str | None = Field(None, max_length=500)


class GatewayPatchIn(_Position):
    _NOT_NULL = ("name", "lora_network_id")
    name: str | None = Field(None, min_length=1, max_length=100)
    location_desc: str | None = Field(None, max_length=200)
    lora_network_id: int | None = None
    status: Literal["disabled"] | None = None  # từ chối/tạm dừng; bật lại bằng approve

    def fields(self) -> dict:
        return {k: v for k, v in self.model_dump(exclude_unset=True).items() if k not in ("latitude", "longitude")}


class GatewayApproveIn(_Position):
    """Duyệt Gateway kèm tên, mô tả vị trí, tọa độ (đều tùy chọn, A3)."""

    _NOT_NULL = ("name",)
    name: str | None = Field(None, min_length=1, max_length=100)
    location_desc: str | None = Field(None, max_length=200)

    def fields(self) -> dict:
        return {k: v for k, v in self.model_dump(exclude_unset=True).items() if k not in ("latitude", "longitude")}


class NetworkCreateIn(_Strict):
    code: str = Field(pattern=r"^[a-z0-9_-]{1,30}$")
    name: str = Field(min_length=1, max_length=100)
    note: str | None = Field(None, max_length=500)


class NetworkPatchIn(_Strict):
    _NOT_NULL = ("name",)
    name: str | None = Field(None, min_length=1, max_length=100)
    note: str | None = Field(None, max_length=500)
