# SPIKE (subbox-workspace#119): client-side Beat This! on Windows CI

`.github/workflows/spike-client-beats.yml` packages the app for win x64 and arm64 and runs the headless beats spike
(`src/main/features/core/beats/`) on 6 Creative Commons tracks of the prod demo library, fetched from Jamendo
(CC BY / BY-SA; `docs/demo-library/prod-demoadmin-manifest.tsv` in subbox-workspace). `cc-reference.json` holds each
file's sha256 and the torch (beat_this final0) beats and downbeats, computed on macOS with ffmpeg decode.
`run.mjs` runs every execution provider and compares with the reference. Not for merge.
