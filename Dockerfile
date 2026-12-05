# All external resources are fetched at build time, never in the player's browser.
FROM node:22-bookworm-slim AS renderer
WORKDIR /build
RUN npm install --no-audit --no-fund --save-exact three@0.170.0 esbuild@0.25.10 @dimforge/rapier3d-compat@0.17.3
COPY web/engine/renderer.js web/engine/flashlight.js web/engine/physics.js web/engine/architecture.js web/engine/xr.js web/engine/room_decor.js web/engine/hotel_room.js web/engine/hotel_layout.json web/engine/hotel_reference.json web/engine/shotfx.js web/engine/impact_marks.js web/engine/display_prop.js web/engine/wall_layout.js web/engine/wall_mesh.js web/engine/hand_mesh.js web/engine/avatar_hands.js web/engine/portal_door.js web/engine/optional_asset.js web/engine/hotel_lobby.js web/engine/lobby_layout.js web/engine/lobby_layout.json web/engine/hotel_connections.js web/engine/character.js web/engine/character_options.json web/engine/realistic_character.js web/engine/rocketbox_look.js web/engine/rocketbox_manifest.json web/engine/room_customization.js web/engine/avatar_room_pose.js web/engine/free_world.js web/engine/village.js web/engine/village_damage.js web/engine/village_landscape.js web/engine/village_interior.js web/engine/free_weather.js web/engine/free_terrain.js web/engine/free_nature.js web/engine/free_vegetation.js web/engine/free_traffic.js web/engine/street_models.js web/engine/model_fit.js web/engine/hospital_shell.js web/engine/free_world_layout.json ./
COPY web/engine/wall_layout.json /build/wall_layout.json
COPY web/engine/building_layout.json /build/building_layout.json
COPY web/engine/avatar_images.js web/engine/service_model_damage.js web/engine/vehicle_damage_progressive.js ./
COPY scripts/physics_smoke.mjs scripts/visual_smoke.mjs scripts/realistic_avatar_smoke.mjs scripts/avatar_images_smoke.mjs scripts/room_customization_smoke.mjs scripts/ambulance_pose_smoke.mjs ./
COPY scripts/service_damage_smoke.mjs scripts/hospital_structure_smoke.mjs ./
COPY scripts/npc_frame_smoke.mjs ./
COPY web/game.js web/index.html web/updater.js web/audio.js web/free-world-transport.js web/free-world-worker.js web/world-preload.js scripts/game_only_smoke.mjs scripts/world_preload_smoke.mjs ./
COPY web/world-sync.js web/world-socket.js web/asset-cache.js web/asset-cache-worker.js scripts/world_sync_smoke.mjs scripts/asset_cache_smoke.mjs ./
COPY scripts/world_input_smoke.mjs ./
COPY web/engine/npc_gait_math.js web/engine/npc_gait_client.js web/engine/npc_gait_worker.js web/engine/npc_pose_rig.js web/engine/model_texture_loader.js ./
COPY web/engine/vehicle_prediction.js web/engine/vehicle_collision.js web/engine/world_collision_math.js web/engine/vehicle_physics_client.js web/engine/vehicle_physics_worker.js scripts/vehicle_prediction_smoke.mjs scripts/vehicle_prediction_view_smoke.mjs scripts/client_parallel_smoke.mjs ./
COPY tests/test_audio.mjs /build/tests/test_audio.mjs
COPY web/audio.js /build/web/audio.js
RUN node --check game.js && node --check updater.js && node --check free-world-transport.js && node --check free-world-worker.js && node --check world-preload.js && node game_only_smoke.mjs && node world_preload_smoke.mjs && node tests/test_audio.mjs
RUN node --check world-socket.js && node --check asset-cache.js && node --check asset-cache-worker.js && node world_sync_smoke.mjs && node asset_cache_smoke.mjs && node vehicle_prediction_smoke.mjs && node world_input_smoke.mjs
# Rapier 0.17.3 advertises a CJS entry that esbuild may interpret as ESM.
# Bypass package entry resolution for both builds; use the same embedded-WASM ESM file.
RUN test -s node_modules/@dimforge/rapier3d-compat/rapier.es.js
RUN ./node_modules/.bin/esbuild physics_smoke.mjs --bundle --platform=node --format=esm --alias:@dimforge/rapier3d-compat=./node_modules/@dimforge/rapier3d-compat/rapier.es.js --outfile=/build/physics_smoke.bundle.mjs && node /build/physics_smoke.bundle.mjs
RUN ./node_modules/.bin/esbuild visual_smoke.mjs --bundle --platform=node --format=esm --alias:@dimforge/rapier3d-compat=./node_modules/@dimforge/rapier3d-compat/rapier.es.js --outfile=/build/visual_smoke.bundle.mjs && node /build/visual_smoke.bundle.mjs
RUN ./node_modules/.bin/esbuild realistic_avatar_smoke.mjs --bundle --platform=node --format=esm --alias:@dimforge/rapier3d-compat=./node_modules/@dimforge/rapier3d-compat/rapier.es.js --outfile=/build/realistic_avatar_smoke.bundle.mjs && node /build/realistic_avatar_smoke.bundle.mjs
RUN ./node_modules/.bin/esbuild npc_frame_smoke.mjs --bundle --platform=node --format=esm --alias:@dimforge/rapier3d-compat=./node_modules/@dimforge/rapier3d-compat/rapier.es.js --outfile=/build/npc_frame_smoke.bundle.mjs && node /build/npc_frame_smoke.bundle.mjs
RUN ./node_modules/.bin/esbuild avatar_images_smoke.mjs --bundle --platform=node --format=esm --alias:@dimforge/rapier3d-compat=./node_modules/@dimforge/rapier3d-compat/rapier.es.js --outfile=/build/avatar_images_smoke.bundle.mjs && node /build/avatar_images_smoke.bundle.mjs
RUN ./node_modules/.bin/esbuild room_customization_smoke.mjs --bundle --platform=node --format=esm --alias:@dimforge/rapier3d-compat=./node_modules/@dimforge/rapier3d-compat/rapier.es.js --outfile=/build/room_customization_smoke.bundle.mjs && node /build/room_customization_smoke.bundle.mjs
RUN ./node_modules/.bin/esbuild service_damage_smoke.mjs --bundle --platform=node --format=esm --alias:@dimforge/rapier3d-compat=./node_modules/@dimforge/rapier3d-compat/rapier.es.js --outfile=/build/service_damage_smoke.bundle.mjs && node /build/service_damage_smoke.bundle.mjs \
    && ./node_modules/.bin/esbuild hospital_structure_smoke.mjs --bundle --platform=node --format=esm --alias:@dimforge/rapier3d-compat=./node_modules/@dimforge/rapier3d-compat/rapier.es.js --outfile=/build/hospital_structure_smoke.bundle.mjs && node /build/hospital_structure_smoke.bundle.mjs
RUN ./node_modules/.bin/esbuild ambulance_pose_smoke.mjs --bundle --platform=node --format=esm --alias:@dimforge/rapier3d-compat=./node_modules/@dimforge/rapier3d-compat/rapier.es.js --outfile=/build/ambulance_pose_smoke.bundle.mjs && node /build/ambulance_pose_smoke.bundle.mjs
RUN ./node_modules/.bin/esbuild vehicle_prediction_view_smoke.mjs --bundle --platform=node --format=esm --alias:@dimforge/rapier3d-compat=./node_modules/@dimforge/rapier3d-compat/rapier.es.js --outfile=/build/vehicle_prediction_view_smoke.bundle.mjs && node /build/vehicle_prediction_view_smoke.bundle.mjs
RUN ./node_modules/.bin/esbuild renderer.js --bundle --platform=browser --format=esm --alias:@dimforge/rapier3d-compat=./node_modules/@dimforge/rapier3d-compat/rapier.es.js --target=es2020 --minify --outfile=/build/renderer.bundle.js && cp node_modules/three/LICENSE /build/THREE-LICENSE.txt

RUN ./node_modules/.bin/esbuild client_parallel_smoke.mjs --bundle --platform=node --format=esm --outfile=/build/client_parallel_smoke.bundle.mjs && node /build/client_parallel_smoke.bundle.mjs
RUN ./node_modules/.bin/esbuild vehicle_physics_worker.js --bundle --platform=browser --format=esm --target=es2020 --minify --outfile=/build/vehicle-physics-worker.bundle.js

RUN ./node_modules/.bin/esbuild npc_gait_worker.js --bundle --platform=browser --format=esm --target=es2020 --minify --outfile=/build/npc-gait-worker.bundle.js

# Independently cached, pinned and integrity-checked finished Rocketbox GLBs.
FROM python:3.13-slim AS realistic-avatar
WORKDIR /build
COPY scripts/download_rocketbox.py ./download_rocketbox.py
COPY web/engine/rocketbox_manifest.json ./rocketbox_manifest.json
RUN python -u download_rocketbox.py --manifest rocketbox_manifest.json --output /build/rocketbox

FROM python:3.13-slim AS assets
WORKDIR /build
COPY scripts/download_assets.py ./download_assets.py
RUN python -u download_assets.py --output /build/polyhaven --core-only

# Optional imagery is isolated: a rate limit never invalidates the room cache.
FROM assets AS realism
COPY scripts/download_realism.py ./download_realism.py
RUN python -u download_realism.py --output /build/polyhaven

FROM realism AS decor
COPY scripts/download_decor.py ./download_decor.py
RUN python -u download_decor.py --output /build/polyhaven

FROM decor AS hotel-assets
COPY scripts/download_hotel_assets.py ./download_hotel_assets.py
RUN python -u download_hotel_assets.py /build/polyhaven

FROM hotel-assets AS photos
COPY optional-photos/ /build/optional-photos/
ARG SECOND_LIVE_PHOTO_REFRESH=0
ARG SECOND_LIVE_WIKIMEDIA_CONTACT=""
RUN echo "Photo refresh: ${SECOND_LIVE_PHOTO_REFRESH}" && SECOND_LIVE_WIKIMEDIA_CONTACT="${SECOND_LIVE_WIKIMEDIA_CONTACT}" python -u download_assets.py --output /build/polyhaven --photos-only --local-photos /build/optional-photos

FROM photos AS hands
COPY scripts/download_hands.py ./download_hands.py
COPY optional-hands/ /build/optional-hands/
RUN python -u download_hands.py --output /build/polyhaven --local /build/optional-hands

FROM hands AS gameprops
COPY scripts/download_m16.py ./download_m16.py
RUN python -u download_m16.py --output /build/polyhaven

FROM gameprops AS door
COPY scripts/download_door.py ./download_door.py
RUN python -u download_door.py --output /build/polyhaven

FROM door AS nature
COPY scripts/download_assets.py scripts/download_nature.py ./
RUN python -u download_nature.py /build/polyhaven

# Transcode optional Basis/KTX2 textures outside the browser, preserving meshopt geometry.
FROM nature AS vegetation-assets
COPY scripts/download_vegetation.py scripts/download_service_assets.py ./
RUN python -u download_vegetation.py --self-test && python -u download_vegetation.py /build/polyhaven

FROM vegetation-assets AS traffic-assets
COPY scripts/bundle_premium_vehicles.py scripts/download_service_assets.py ./
RUN python -u bundle_premium_vehicles.py /build/polyhaven/premium-vehicles
# New CC0 village assets are qualified by the same native door tests.
COPY scripts/download_modern_buildings.py ./
RUN python -m pip install --no-cache-dir --only-binary=:all: Pillow==12.2.0
COPY optional-city-models/ /build/optional-city-models/
RUN python -u download_modern_buildings.py --self-test \
    && python -u download_modern_buildings.py /build/optional-city-models
RUN python -u download_service_assets.py --self-test \
    && python -u download_service_assets.py /build/polyhaven/service-models /build/polyhaven/world-models /build/optional-city-models \
    && rm -rf /build/optional-city-models

FROM renderer AS door-converted
COPY --from=traffic-assets /build/polyhaven /build/polyhaven
COPY scripts/convert_door.mjs scripts/door_texture_smoke.mjs scripts/building_model_smoke.mjs scripts/hospital_layout.mjs ./
RUN node /build/door_texture_smoke.mjs && node /build/convert_door.mjs /build/polyhaven /build/node_modules/three/examples/jsm/libs/basis
RUN ./node_modules/.bin/esbuild building_model_smoke.mjs --bundle --platform=node --format=esm --alias:@dimforge/rapier3d-compat=./node_modules/@dimforge/rapier3d-compat/rapier.es.js --external:./convert_door.mjs --outfile=/build/building_model_smoke.bundle.mjs && node /build/building_model_smoke.bundle.mjs /build/polyhaven

FROM renderer AS avatar-check
COPY --from=realistic-avatar /build/rocketbox /build/rocketbox
COPY --from=hands /build/polyhaven/hands /build/hands
COPY scripts/avatar_smoke.mjs ./avatar_smoke.mjs
RUN ./node_modules/.bin/esbuild avatar_smoke.mjs --bundle --platform=node --format=esm --alias:@dimforge/rapier3d-compat=./node_modules/@dimforge/rapier3d-compat/rapier.es.js --outfile=/build/avatar_smoke.bundle.mjs && node /build/avatar_smoke.bundle.mjs
RUN node /build/avatar_images_smoke.bundle.mjs /build/rocketbox
RUN node /build/ambulance_pose_smoke.bundle.mjs /build/rocketbox
RUN node /build/npc_frame_smoke.bundle.mjs /build/rocketbox/ryan_smart.glb

# Normalize and validate real vehicle recordings in an isolated build stage.
FROM python:3.13-slim-bookworm AS vehicle-audio
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg && rm -rf /var/lib/apt/lists/*
COPY scripts/download_vehicle_audio.py /tmp/download_vehicle_audio.py
RUN python -u /tmp/download_vehicle_audio.py --self-test \
    && python -u /tmp/download_vehicle_audio.py /build/vehicle-audio

# Game-only runtime; retained player identity uses the standard library.
FROM python:3.13-slim-bookworm
WORKDIR /app
COPY server.py updater_api.py wall_damage.py world_capture.py hotel_lobby.py game_accounts.py room_models.py free_world.py free_terrain.py free_traffic.py traffic_flow.py vehicle_handling.py vehicle_dynamics.py vehicle-handling.json vehicle_service.py medical_service.py hospital_damage.py service_damage.py village_maintenance.py village.py village_event.py village_structure.py village_assets.py /app/
COPY --chmod=0644 scripts/game_only_smoke.py /app/game_only_smoke.py
COPY world_socket.py world_sync.py vehicle_prediction.py world_impact_store.py /app/
COPY --chmod=0644 scripts/taxi_parking_smoke.py /app/taxi_parking_smoke.py
COPY web/ /app/web/
COPY --from=vehicle-audio /build/vehicle-audio /app/web/assets/vehicle-audio
RUN rm -f /app/web/scanner.html /app/web/panorama.html /app/web/capture.js /app/web/capture-flow.js /app/web/capture-quality.js /app/web/capture.css /app/web/panorama.js /app/web/panorama-flow.js /app/web/panorama.css /app/web/device-access.js /app/web/app.js /app/web/style.css /app/web/engine/capture-view.js
COPY --from=avatar-check /build/renderer.bundle.js /app/web/engine/renderer.bundle.js
COPY --from=renderer /build/THREE-LICENSE.txt /app/web/engine/THREE-LICENSE.txt
COPY --from=renderer /build/vehicle-physics-worker.bundle.js /app/web/engine/vehicle-physics-worker.bundle.js
COPY --from=renderer /build/npc-gait-worker.bundle.js /app/web/engine/npc-gait-worker.bundle.js
COPY --from=renderer /build/node_modules/three/examples/jsm/libs/basis/basis_transcoder.js /build/node_modules/three/examples/jsm/libs/basis/basis_transcoder.wasm /app/web/engine/basis/
COPY --from=realistic-avatar /build/rocketbox/ /app/web/assets/avatars/data/
COPY docs/AVATAR-LICENSE.txt /app/web/assets/avatars/LICENSE.txt
COPY optional-npcs/ /tmp/optional-npcs/
COPY scripts/bundle_npc_assets.py /tmp/bundle_npc_assets.py
RUN python -u /tmp/bundle_npc_assets.py /tmp/optional-npcs /app/web/assets/avatars/data && rm -rf /tmp/optional-npcs /tmp/bundle_npc_assets.py
COPY --from=door-converted /build/polyhaven /app/web/assets/polyhaven/
ARG SECOND_LIVE_REVISION=local
LABEL org.opencontainers.image.revision=${SECOND_LIVE_REVISION}
ENV SECOND_LIVE_REVISION=${SECOND_LIVE_REVISION}
ENV PYTHONUNBUFFERED=1 SECOND_LIVE_BIND=0.0.0.0 SECOND_LIVE_PORT=8765 SECOND_LIVE_DATA_DIR=/app/data
# Local Git checkouts can inherit umask 077 from sudo/start.sh. Docker COPY
# preserves source modes, so normalize only code and static assets in the image.
COPY scripts/runtime_permissions.py /app/runtime_permissions.py
RUN useradd -m appuser && mkdir -p /app/data && chown -R appuser:appuser /app/data \
    && python /app/runtime_permissions.py --normalize /app
USER appuser
# Keep deployment gating small: permission and runtime-import checks only.
# Exhaustive simulated gameplay tests are opt-in and not representative of
# client FPS/latency under real multiplayer load.
RUN python /app/runtime_permissions.py --check /app \
    && python -B -c "import server, free_world, free_traffic, village, service_damage"
VOLUME ["/app/data"]
EXPOSE 8765
CMD ["python", "server.py"]
