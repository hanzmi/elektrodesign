# Fixtures souboru projektu .edc

- `v0-minimal.project.json` – `project.json` z fiktivní prototypové verze schématu 0.
  Test v `packages/io` ho zabalí do .edc a ověří migraci na aktuální verzi.
  Při každé nové verzi schématu sem přibude fixture předchozí verze.
- `v1-one-floor.project.json` – projekt verze 1 (M0) s jedním podlažím; migrace v1 → v2 (M1).
