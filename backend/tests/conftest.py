"""Test fixtures. Records created here exist only in the throwaway test database and are wiped between tests.
They are never used outside the test suite (see the no-fake-data rule in docs/)."""

import os
import uuid
from dataclasses import dataclass

import httpx
import pytest
from sqlalchemy import text

import app.models  # noqa: F401
from app.core.config import Settings
from app.core.security import hash_password
from app.db.base import Base
from app.db.session import make_engine, make_sessionmaker
from app.main import create_app
from app.models import Organisation, Role, User

TEST_DB = os.environ.get("NAVISYNC_TEST_DATABASE_URL")
if not TEST_DB:
    pytest.skip("Set NAVISYNC_TEST_DATABASE_URL to run database tests", allow_module_level=True)

TEST_PASSWORD = "initial-Temp-pass-1"


@pytest.fixture(scope="session")
def settings(tmp_path_factory) -> Settings:
    return Settings(
        environment="test",
        database_url=TEST_DB,
        jwt_secret="test-secret-" + "x" * 40,
        checkpoint_key="test-checkpoint-key-" + "y" * 40,
        login_max_failures=3,
        login_lockout_minutes=15,
        file_storage_dir=str(tmp_path_factory.mktemp("files")),  # uploads from tests never touch real storage
        max_upload_bytes=100 * 1024,
        monitor_interval_s=0,  # tests run the checks directly with a chosen "now"
    )


@pytest.fixture(scope="session")
async def engine(settings):
    eng = make_engine(settings.database_url)
    async with eng.begin() as conn:
        await conn.run_sync(Base.metadata.drop_all)
        await conn.run_sync(Base.metadata.create_all)
    yield eng
    await eng.dispose()


@pytest.fixture
async def db(engine):
    tables = ", ".join(t.name for t in reversed(Base.metadata.sorted_tables))
    async with engine.begin() as conn:
        await conn.execute(text(f"TRUNCATE {tables} CASCADE"))
    async with make_sessionmaker(engine)() as session:
        yield session


@pytest.fixture
async def client(settings, engine, db):
    application = create_app(settings)
    application.state.engine = engine
    application.state.sessionmaker = make_sessionmaker(engine)
    transport = httpx.ASGITransport(app=application)
    async with httpx.AsyncClient(transport=transport, base_url="http://test/api/v1") as c:
        yield c


@dataclass
class Account:
    org_code: str
    employee_id: str
    password: str
    user_id: uuid.UUID
    org_id: uuid.UUID


async def make_org(db, code: str) -> Organisation:
    org = Organisation(id=uuid.uuid4(), code=code, name=f"Test org {code}")
    db.add(org)
    await db.commit()
    return org


async def make_user(db, org: Organisation, employee_id: str, role: Role = Role.WORKER,
                    must_change: bool = False) -> Account:
    user = User(
        id=uuid.uuid4(), organisation_id=org.id, employee_id=employee_id, full_name=f"Test user {employee_id}",
        role=role, password_hash=hash_password(TEST_PASSWORD), must_change_password=must_change,
    )
    db.add(user)
    await db.commit()
    return Account(org.code, employee_id, TEST_PASSWORD, user.id, org.id)


async def login(client: httpx.AsyncClient, acct: Account, password: str | None = None) -> httpx.Response:
    return await client.post("/auth/login", json={
        "organisation_code": acct.org_code, "employee_id": acct.employee_id,
        "password": password or acct.password, "device": {"platform": "android", "app_version": "test"},
    })


async def bearer(client: httpx.AsyncClient, acct: Account) -> dict[str, str]:
    r = await login(client, acct)
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['access_token']}"}
