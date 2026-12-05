import uuid

from app.core.security import (
    format_refresh_token,
    generate_temporary_password,
    hash_password,
    parse_refresh_token,
    password_policy_errors,
    verify_password,
)


def test_argon2_roundtrip():
    h = hash_password("correct horse battery")
    assert h.startswith("$argon2id$")
    assert verify_password(h, "correct horse battery")
    assert not verify_password(h, "wrong")
    assert not verify_password("not-a-hash", "x")


def test_refresh_token_format():
    sid = uuid.uuid4()
    assert parse_refresh_token(format_refresh_token(sid, "abc.def")) == (sid, "abc.def")
    assert parse_refresh_token("nope") is None
    assert parse_refresh_token("not-a-uuid.secret") is None


def test_temporary_password_shape():
    p = generate_temporary_password()
    assert len(p) == 19 and p.count("-") == 3
    assert not set(p) & set("0O1lI")
    assert password_policy_errors(p, "W1") == []


def test_password_policy():
    assert password_policy_errors("short", "W1")
    assert password_policy_errors("contains-w100-id", "W100")
    assert password_policy_errors("a-perfectly-fine-one", "W100") == []
