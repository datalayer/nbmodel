# Making a release

One tag `vX.Y.Z` releases `nbmodel` to PyPI and `@datalayer/nbmodel` to npm,
through `.github/workflows/release.yaml` and trusted publishing (no stored
token). The version is `package.json`'s, for both packages.

1. Bump `version` in `package.json` and add the entry to `CHANGELOG.md`.
2. Tag the commit on `main` and push the tag:

   ```bash
   git tag vX.Y.Z
   git push origin vX.Y.Z
   ```

The workflow refuses a tag that differs from the version, runs the tests,
then publishes. The details are in [docs/docs/release.md](docs/docs/release.md).
