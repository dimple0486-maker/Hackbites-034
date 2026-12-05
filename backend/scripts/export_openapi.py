"""Write the API's OpenAPI schema to packages/api-types/openapi.json (no database needed).

    .venv\\Scripts\\python.exe scripts\\export_openapi.py
"""

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.core.config import Settings  # noqa: E402
from app.main import create_app  # noqa: E402

settings = Settings(
    environment="development",
    database_url="postgresql+asyncpg://unused@localhost/unused",
    jwt_secret="schema-export-only-" + "x" * 32,
    checkpoint_key="schema-export-only-" + "x" * 32,
)
schema = create_app(settings).openapi()
out = Path(__file__).resolve().parents[2] / "packages" / "api-types" / "openapi.json"
out.parent.mkdir(parents=True, exist_ok=True)
out.write_text(json.dumps(schema, indent=2) + "\n", encoding="utf-8")
print(f"Wrote {out}")
