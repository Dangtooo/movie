"""Shared validation for native FastAPI and the private Cloudflare Python adapter."""
import re
from pydantic import BaseModel, ConfigDict, Field, SecretStr, field_validator


class LoginInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    email: str = Field(min_length=3, max_length=254)
    password: SecretStr = Field(min_length=1, max_length=128)

    @field_validator("email", mode="before")
    @classmethod
    def email_format(cls, value):
        if not isinstance(value, str):
            raise ValueError("Email không hợp lệ")
        value = value.strip().casefold()
        if not re.fullmatch(r"[A-Za-z0-9.!#$%&\'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)+", value):
            raise ValueError("Email không hợp lệ")
        if ".." in value.split("@")[0]:
            raise ValueError("Email không hợp lệ")
        return value

    @field_validator("password")
    @classmethod
    def unicode_password(cls, value):
        value.get_secret_value().encode("utf-8")
        return value


class RegisterInput(LoginInput):
    name: str = Field(min_length=2, max_length=60)
    password: SecretStr = Field(min_length=8, max_length=128)

    @field_validator("name", mode="before")
    @classmethod
    def clean_name(cls, value):
        if not isinstance(value, str):
            raise ValueError("Tên không hợp lệ")
        value = " ".join(value.split())
        if any(ord(character) < 32 or ord(character) == 127 for character in value):
            raise ValueError("Tên không hợp lệ")
        value.encode("utf-8")
        return value


