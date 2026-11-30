"""API keys stay masked unless an administrator explicitly reveals one."""

import copy
from unittest.mock import Mock

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from api import admin_routes
from core import ai_config


@pytest.fixture
def configured_client(monkeypatch, tmp_path):
    connection = {
        "id": "connection-1",
        "name": "Test connection",
        "api_format": "openai",
        "api_key": "sk-test-private-key-1234",
        "base_url": "https://example.test/v1",
        "primary_model_id": "model-1",
        "models": [{"id": "model-1", "name": "Test model", "model": "test-model", "source": "manual"}],
    }
    monkeypatch.setattr(ai_config, "_store", {
        "version": 3,
        "connections": [connection],
        "active": {"connection_id": "connection-1", "model_id": "model-1"},
    })
    monkeypatch.setattr(ai_config, "_CONFIG_PATH", tmp_path / "ai-config.json")
    monkeypatch.setattr(ai_config.app_config, "AI_API_KEY", "")
    monkeypatch.setattr("api.security.get_current_user", lambda _request: {"role": "admin"})
    app = FastAPI()
    app.include_router(admin_routes.router)
    with TestClient(app) as client:
        yield client, connection


@pytest.mark.parametrize(("key", "expected"), [
    ("", ""),
    ("a", "******"),
    ("ab", "******"),
    ("abc", "a******c"),
    ("abcdefgh", "a******h"),
    ("sk-test-private-key-1234", "sk-t******1234"),
])
def test_api_key_mask_shows_both_ends_without_exposing_short_keys(key, expected):
    assert ai_config.mask_api_key(key) == expected
    if key:
        assert ai_config.mask_api_key(key) != key


def test_configuration_lists_only_masked_keys(configured_client):
    client, connection = configured_client

    response = client.get("/api/admin/ai-config")

    assert response.status_code == 200
    assert response.json()["connections"][0]["api_key"] == "sk-t******1234"
    assert connection["api_key"] not in response.text


def test_administrator_can_explicitly_reveal_key_without_caching_or_mutation(configured_client):
    client, connection = configured_client
    before = copy.deepcopy(ai_config._store)

    response = client.get("/api/admin/ai-config/connections/connection-1/api-key")

    assert response.status_code == 200
    assert response.json() == {"api_key": connection["api_key"]}
    assert response.headers["cache-control"] == "no-store"
    assert ai_config._store == before
    assert not ai_config._CONFIG_PATH.exists()


@pytest.mark.parametrize("user", [None, {"role": "user"}])
def test_non_administrators_cannot_read_key(configured_client, monkeypatch, user):
    client, connection = configured_client
    monkeypatch.setattr("api.security.get_current_user", lambda _request: user)
    read_key = Mock(side_effect=AssertionError("must authorize before reading the secret"))
    monkeypatch.setattr(ai_config, "get_connection_api_key", read_key)

    response = client.get("/api/admin/ai-config/connections/connection-1/api-key")

    assert response.status_code == 403
    assert connection["api_key"] not in response.text
    read_key.assert_not_called()


def test_revealing_missing_connection_returns_not_found(configured_client):
    client, _ = configured_client

    response = client.get("/api/admin/ai-config/connections/missing/api-key")

    assert response.status_code == 404
    assert response.json() == {"detail": "连接不存在"}


def test_editing_without_a_new_key_preserves_secret_and_returns_mask(configured_client):
    client, connection = configured_client
    request = {key: connection[key] for key in ("name", "api_format", "base_url", "models")}
    request.update({"name": "Updated connection", "api_key": "", "primary_model": "test-model"})

    response = client.put("/api/admin/ai-config/connections/connection-1", json=request)

    assert response.status_code == 200
    assert response.json()["connection"]["api_key"] == "sk-t******1234"
    assert ai_config.get_connection_api_key("connection-1") == connection["api_key"]
    assert connection["api_key"] not in response.text
