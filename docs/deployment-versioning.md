# Contract deployment versioning (#2522)

Every contract deployment carries a semantic version, recorded in the
deployment manifest and readable from the live contract, so "which code is on
mainnet?" has one answer.

## Version numbers

- **Source of truth:** the contracts share the workspace version in the root
  `Cargo.toml` (`[workspace.package] version`).
- **Format:** `MAJOR.MINOR.PATCH`, following [SemVer](https://semver.org/).
  Bump it in the PR that changes the contract, before the release is deployed:

| Change | Bump | Examples |
|--------|------|----------|
| Breaking for callers or storage | MAJOR | removing/renaming a function or argument, changing a stored type, changing an error code |
| Backwards-compatible addition | MINOR | a new function, a new optional argument, a new event |
| Fix with the same interface | PATCH | a bug fix, a gas improvement, documentation in the contract |

- **Pre-releases** for testnet trials use a suffix: `0.2.0-rc.1`.
- **Tags:** each deployed release is tagged `contracts-vMAJOR.MINOR.PATCH` on
  the commit that was built, e.g. `contracts-v0.1.0`.

## Reading the version of a live contract

The escrow exposes `version()`, which returns the version its WASM was built
from:

```bash
stellar contract invoke --id "$ESCROW_CONTRACT_ID" --network testnet -- version
# "0.1.0"
```

Compare it with the manifest, and the on-chain WASM hash with the manifest's
`wasm_sha256` (see [deployment.md](deployment.md#verifying-a-deployed-contract)).

## Deployment manifest

`scripts/create_deployment_manifest.py` (run by `deploy_network.sh`) adds a
`release` block next to the source revision and WASM hashes:

```json
"release": {
  "version": "0.1.0",
  "tag": "contracts-v0.1.0",
  "deployed_at": "2026-12-21T12:00:00Z"
}
```

- **Overriding the version:** it defaults to the Cargo.toml version. Set
  `RELEASE_VERSION` or pass `--release-version` to override it; anything that
  isn't SemVer is rejected.
- **Where it's written:**
  - `deployments/<network>.json`: the latest deployment on that network;
  - `deployments/<network>/<version>-<revision12>.json`: one file per
    deployment, kept as the network's history.

## Release checklist

1. Bump `[workspace.package] version` in `Cargo.toml` in the contract PR.
2. Deploy from the merged commit (testnet first, then mainnet per
   [deployment.md](deployment.md)).
3. Check that `version()` on the new contract returns the expected version.
4. Tag the commit `contracts-v<version>` and note the contract IDs in the
   release notes.
5. Keep the manifest from `deployments/`. CI attests it per
   [deployment-provenance.md](deployment-provenance.md).
