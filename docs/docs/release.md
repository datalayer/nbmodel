---
title: Release
sidebar_position: 6
---

# Making a release

One tag releases both packages, with no stored token: PyPI and npm trust
[`.github/workflows/release.yaml`](https://github.com/datalayer/nbmodel/blob/main/.github/workflows/release.yaml) through OIDC (trusted publishing).

| Package              | Registry | Version from                              | GitHub environment |
| -------------------- | -------- | ----------------------------------------- | ------------------ |
| `nbmodel`            | PyPI     | `package.json` (via hatch-nodejs-version) | `pypi`             |
| `@datalayer/nbmodel` | npm      | `package.json`                            | `npm`              |

Both packages carry one version: `package.json`'s. `pyproject.toml` reads it
from there (`[tool.hatch.version] source = "nodejs"`), and
`nbmodel/_version.py` is written at build time, not committed.

## Steps

1. Bump `version` in `package.json`, add the entry to `CHANGELOG.md`, on a
   branch, and open a pull request.
2. Merge, then tag the merge commit and push the tag. The tag carries the
   `v`:

   ```bash
   git checkout main && git pull
   git tag vX.Y.Z
   git push origin vX.Y.Z
   ```

3. The `Release` workflow:
   - refuses a tag that differs from the version in `package.json`;
   - runs the Python and the TypeScript tests on the tagged commit: a tag
     whose tests fail publishes nothing;
   - builds the wheel, the sdist and the npm tarball, and checks that the
     wheel carries the version;
   - publishes to PyPI and to npm what is not there yet, so a re-run after a
     partial upload publishes the rest;
   - creates the GitHub release with generated notes.

## Trusted publishing

- PyPI project `nbmodel`: owner `datalayer`, repository `nbmodel`, workflow
  `release.yaml`, environment `pypi`.
- npm package `@datalayer/nbmodel`: GitHub Actions, organization
  `datalayer`, repository `nbmodel`, workflow filename `release.yaml`,
  environment `npm`. npm provenance also checks `package.json`'s
  `repository.url`, which names this repository.

The registries match the repository, the workflow filename and the
environment exactly; renaming any of them means registering again.

## What a release needs

Nothing of ours: the packages depend on `loro` and `loro-crdt` only. It is
`loro-sync` that depends on this package, so a version of NbModel that
loro-sync asks for is published before that loro-sync is.
