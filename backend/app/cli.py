"""Server-side bootstrap commands, run by whoever deploys the backend.

  navi-sync create-organisation --code ACME --name "Acme Industries"
  navi-sync create-admin --org-code ACME --employee-id E1001 --full-name "Real Person"

There is deliberately no seed or sample-data command.
"""

import argparse
import asyncio
import sys
import uuid

from pydantic import TypeAdapter, ValidationError
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError

from app.core.config import get_settings
from app.core.security import generate_temporary_password, hash_password
from app.db.session import make_engine, make_sessionmaker
from app.models import Organisation, Role, User
from app.schemas.common import Code, EmployeeId, Name
from app.services import audit


def _validate(adapter_type, value: str, label: str) -> str:
    try:
        return TypeAdapter(adapter_type).validate_python(value)
    except ValidationError:
        sys.exit(f"Invalid {label}: {value!r}")


async def _create_org(code: str, name: str) -> None:
    engine = make_engine(get_settings().database_url)
    try:
        async with make_sessionmaker(engine)() as db:
            if await db.scalar(select(Organisation.id).where(Organisation.code == code)) is not None:
                sys.exit(f"An organisation with code {code} already exists.")
            org = Organisation(id=uuid.uuid4(), code=code, name=name)
            db.add(org)
            # The audit row references the organisation, so the organisation must be inserted first.
            await db.flush()
            audit.record(db, action="ORGANISATION_CREATED", entity_type="organisation", entity_id=org.id,
                         organisation_id=org.id, actor_user_id=None, details={"code": code, "via": "cli"})
            try:
                await db.commit()
            except IntegrityError as exc:
                sys.exit(f"Could not create organisation {code}: {exc.orig}")
            print(f"Created organisation {code} ({name}) id={org.id}")
    finally:
        await engine.dispose()


async def _create_admin(org_code: str, employee_id: str, full_name: str) -> None:
    engine = make_engine(get_settings().database_url)
    try:
        async with make_sessionmaker(engine)() as db:
            org = await db.scalar(select(Organisation).where(Organisation.code == org_code))
            if org is None:
                sys.exit(f"No organisation with code {org_code}.")
            if await db.scalar(select(User.id).where(User.organisation_id == org.id,
                                                     User.employee_id == employee_id)) is not None:
                sys.exit(f"Employee ID {employee_id} already exists in {org_code}.")
            temp = generate_temporary_password()
            user = User(
                id=uuid.uuid4(), organisation_id=org.id, employee_id=employee_id, full_name=full_name,
                role=Role.ORG_ADMIN, password_hash=hash_password(temp), must_change_password=True,
            )
            db.add(user)
            await db.flush()
            audit.record(db, action="WORKER_CREATED", entity_type="user", entity_id=user.id,
                         organisation_id=org.id, actor_user_id=None,
                         details={"employee_id": employee_id, "role": "ORG_ADMIN", "via": "cli"})
            try:
                await db.commit()
            except IntegrityError as exc:
                sys.exit(f"Could not create administrator {employee_id}: {exc.orig}")
            print(f"Created administrator {employee_id} in {org_code}.")
            print(f"Temporary password (shown once; must be changed at first sign-in): {temp}")
    finally:
        await engine.dispose()


def main() -> None:
    parser = argparse.ArgumentParser(prog="navi-sync")
    sub = parser.add_subparsers(dest="cmd", required=True)
    p = sub.add_parser("create-organisation")
    p.add_argument("--code", required=True)
    p.add_argument("--name", required=True)
    p = sub.add_parser("create-admin")
    p.add_argument("--org-code", required=True)
    p.add_argument("--employee-id", required=True)
    p.add_argument("--full-name", required=True)
    args = parser.parse_args()

    if sys.platform == "win32":
        asyncio.set_event_loop_policy(asyncio.WindowsSelectorEventLoopPolicy())

    if args.cmd == "create-organisation":
        asyncio.run(_create_org(_validate(Code, args.code, "code"), _validate(Name, args.name, "name")))
    else:
        asyncio.run(_create_admin(
            _validate(Code, args.org_code, "organisation code"),
            _validate(EmployeeId, args.employee_id, "employee ID"),
            _validate(Name, args.full_name, "full name"),
        ))


if __name__ == "__main__":
    main()
