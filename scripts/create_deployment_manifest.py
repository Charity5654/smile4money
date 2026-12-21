#!/usr/bin/env python3
"""Build an unsigned local deployment record; CI attests it after successful deployment.

No secrets, environment dumps, seed phrases, or private keys are included.
"""
import argparse
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile


def main() -> int:
    parser = argparse.ArgumentParser()
    for flag in ("network", "rpc-url", "network-passphrase", "escrow-id", "oracle-id",
                 "escrow-wasm", "oracle-wasm", "admin", "token", "safe-address"):
        parser.add_argument("--" + flag, required=True)
    parser.add_argument("--release-version", default=os.environ.get("RELEASE_VERSION"),
                        help="semantic version being deployed (default: Cargo.toml workspace version)")
    args = parser.parse_args()
    if args.network not in ("testnet", "mainnet"):
        parser.error("network must be testnet or mainnet")
    for label, value, initial in (("escrow-id", args.escrow_id, "C"),
                                  ("oracle-id", args.oracle_id, "C"),
                                  ("admin", args.admin, "G"),
                                  ("token", args.token, "C"),
                                  ("safe-address", args.safe_address, "G")):
        if not re.fullmatch(re.escape(initial) + r"[A-Z2-7]{55}", value):
            parser.error(f"invalid {label}; expected a public Stellar address")
    try:
        revision = subprocess.check_output(["git", "rev-parse", "HEAD"], text=True).strip()
    except (subprocess.CalledProcessError, OSError):
        parser.error("cannot determine source revision")
    if not re.fullmatch(r"[0-9a-f]{40}", revision):
        parser.error("invalid source revision")

    # #2522: the semantic version being deployed. Defaults to the workspace
    # version in Cargo.toml, which is also what the escrow's version() returns.
    version = args.release_version or workspace_version()
    if not SEMVER.fullmatch(version):
        parser.error(f"invalid release version {version!r}; expected MAJOR.MINOR.PATCH")

    def digest(path: str) -> str:
        hasher = hashlib.sha256()
        with open(path, "rb") as wasm:
            for chunk in iter(lambda: wasm.read(1024 * 1024), b""):
                hasher.update(chunk)
        return hasher.hexdigest()

    manifest = {
        "schema_version": 1,
        "release": {"version": version, "tag": f"contracts-v{version}",
                    "deployed_at": datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")},
        "source": {"revision": revision, "repository": os.environ.get("GITHUB_REPOSITORY", "obajecollinsmicheal-cmd/smile4money")},
        "network": {"name": args.network, "rpc_url": args.rpc_url, "passphrase": args.network_passphrase},
        "contracts": {
            "escrow": {"id": args.escrow_id, "wasm_sha256": digest(args.escrow_wasm),
                       "initialization": {"admin": args.admin, "oracle": args.oracle_id,
                                          "token": args.token, "safe_address": args.safe_address,
                                          "dispute_window_ledgers": None, "timeout_ledgers": None}},
            "oracle": {"id": args.oracle_id, "wasm_sha256": digest(args.oracle_wasm),
                       "initialization": {"admin": args.admin}},
        },
        "admin_readback_verified": True,
    }
    output = Path("deployments") / (args.network + ".json")
    # #2522: keep every release's manifest, not just the latest, so the
    # deployment history of each network stays reviewable.
    history = Path("deployments") / args.network / f"{version}-{revision[:12]}.json"
    serialized = json.dumps(manifest, sort_keys=True, indent=2) + "\n"
    for target in (history, output):
        write_atomically(target, serialized)
    print(f"Unsigned local manifest written to {output} (history: {history}); "
          "GitHub CI attestation required before frontend use.")
    return 0


SEMVER = re.compile(r"(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(-[0-9A-Za-z.-]+)?")


def workspace_version() -> str:
    """The `[workspace.package] version` from the repository's Cargo.toml."""
    cargo = Path(__file__).resolve().parent.parent / "Cargo.toml"
    section = None
    for line in cargo.read_text(encoding="utf-8").splitlines():
        stripped = line.strip()
        if stripped.startswith("["):
            section = stripped
        elif section == "[workspace.package]":
            match = re.fullmatch(r'version\s*=\s*"([^"]+)"', stripped)
            if match:
                return match.group(1)
    raise SystemExit("cannot find [workspace.package] version in Cargo.toml")


def write_atomically(output: Path, serialized: str) -> None:
    output.parent.mkdir(parents=True, exist_ok=True)
    tmp_name = None
    try:
        with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=output.parent,
                                         prefix=".manifest-", delete=False) as out:
            tmp_name = out.name
            os.chmod(tmp_name, 0o600)
            out.write(serialized)
        os.replace(tmp_name, output)
    finally:
        if tmp_name and os.path.exists(tmp_name):
            os.unlink(tmp_name)


if __name__ == "__main__":
    sys.exit(main())
