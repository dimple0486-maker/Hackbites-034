"""The bootstrap CLI that a deployer runs once: create an organisation, then its first administrator."""

import pytest

from app import cli


async def test_cli_creates_organisation_then_admin_who_can_sign_in(settings, db, client, monkeypatch, capsys):
    monkeypatch.setattr(cli, "get_settings", lambda: settings)

    await cli._create_org("CLIORG", "Cli Organisation")
    await cli._create_admin("CLIORG", "ADM1", "First Admin")
    out = capsys.readouterr().out
    assert "Created organisation CLIORG" in out
    temp = out.split("first sign-in): ")[1].strip()

    login = await client.post("/auth/login", json={"organisation_code": "CLIORG", "employee_id": "ADM1",
                                                   "password": temp})
    assert login.status_code == 200, login.text
    assert login.json()["must_change_password"] is True

    with pytest.raises(SystemExit, match="already exists"):
        await cli._create_org("CLIORG", "Again")
    with pytest.raises(SystemExit, match="already exists"):
        await cli._create_admin("CLIORG", "ADM1", "Again")
    with pytest.raises(SystemExit, match="No organisation"):
        await cli._create_admin("NOPE", "ADM2", "Nobody")
