# Second Live Distributed World Engine — implementation boundary

Status: experimental offline foundation, not a released mesh, no public endpoint.
Existing solo and private game behavior is untouched. This branch is independent
of the pending 0.15.83/0.15.84 releases.

## Ownership and hosting

- Solo: local game without external authority.
- Private: independent instance and local administration.
- Mesh: explicitly opt-in. The official network owner controls membership,
  protocol compatibility, global moderation and official releases.
- Public GitHub source cannot prevent a self-hoster modifying their own instance.
  Official mesh authority must never be based solely on a GitHub username,
  a shared secret embedded in source or a GitHub token. The repository owner
  designates a separately secured signing root (offline key, recovery process,
  signed rotation). Nodes obtain short-lived, revocable certificates; use mTLS,
  bind RPC caller identity to the certificate and require explicit admission.
  Local administrators are not global administrators.
- No account passwords, signing keys, private messages or global account DB
  copies are distributed to untrusted workers. Do not expose the prototype
  Authority class directly via HTTP.

## Simulation

First distribute independent worlds and asset caching; next offload bounded
stateless navigation work to approved workers, validating returned paths and
keeping the existing authoritative simulation local. Only then add region
transfer. Use proximity and latency as well as CPU/RAM capacity in scheduling.
Cross-ocean synchronous physics is not a suitable default.

The experimental SQLite authority implements one durable holder per
(world, region) with expiring leases and increasing fencing epochs. The
authority must be a single logical writer. Its prototype checkpoint stores at
most 1 MiB opaque bytes and rejects revoked or stale writers; it is NOT a
game snapshot. Production must integrate fencing with EVERY authoritative
simulation write/publication, persist full checkpoints, handle replay, dedupe,
draining and client handover, and use quorum-backed authority for HA.
Until that exists, freeze or disconnect a partitioned region; do not elect
independent owners. Secure monotonic lease time across restarts and clock
adjustments is a production requirement. This module uses wall-clock time
for the isolated prototype; never use its lease as production split-brain
protection. Do not store this SQLite file on a shared filesystem.

## Community Worldbuilder

Design: simple top-down city editor, no 3D modelling knowledge required.
First version uses a 30 x 30 grid of ten-metre cells (300 x 300 m, matching
current map extent); this is a draft layout, not a compiled playable map.
Tiles represent roads, paths, residential/commercial zones, parks, water
and services. Select a tool, paint cells, rotate catalog models, undo/redo,
preview, validate and publish a version. No executable scripts, arbitrary
external URLs or uncontrolled model imports in the first version.
Catalog keys are references, not embedded files.

Coordinates: x/z indices 0..29, each cell covers 10 m. Proposed world-space
mapping for the cell centre is (x*10-145, z*10-145). The production compiler
must reserve the hotel/portal entrance, generate consistent collision,
navigation and lane graphs, check model footprints and accessibility,
derive terrain and spawn height, and validate budgets before publication.
The editor should later support layered terrain, roads, zones, assets and
interiors rather than forcing each to share a single tile slot.
Publish immutable versions; keep local drafts separate from live state.
Global publication is subject to owner policy, asset rights and moderation.
Existing built-in world remains available unchanged.

## Before public beta

1. Finish and test 0.15.83, spatial audio and rights-cleared TV integration.
2. Introduce opt-in instance identity, secure admission and a read-only
   directory; test unauthorised, revoked and incompatible nodes.
3. Add remote navigation worker protocol, quotas, deadlines, validation,
   failback, and two-host network tests. No arbitrary code execution.
4. Implement editor UI, compiler and playable preview; add save/reopen,
   rollback, version negotiation and server-side validation.
5. Add region handover, durable real simulation state and fenced writes;
   test concurrent claim, packet loss, partition, restart and recovery.
6. Review license and third-party asset/media rights, privacy and moderation.
   Load-test actual multiplayer on public infrastructure before launch.

Run isolated unit tests from repository root:
    python -m unittest discover -s tests -p test_distributed_world.py -v

These tests exercise local control-plane and draft primitives only.
No distributed transport, cryptographic trust, resource scheduler, editor UI,
media integration or game server routing has been implemented here.
