# All external resources are fetched at build time, never in the player's browser.
FROM node:22-bookworm-slim AS renderer
WORKDIR /build
RUN npm install --no-audit --no-fund --save-exact three@0.170.0 esbuild@0.25.10 @dimforge/rapier3d-compat@0.17.3
COPY scripts/build_browser_basis.mjs ./
RUN node build_browser_basis.mjs
COPY web/engine/titan.js web/engine/impact_fragments.js web/engine/debris_physics.js web/engine/structure_fracture.js web/engine/settlement_collapse.js web/engine/collapse.js web/engine/harbor_fracture.js web/engine/harbor.js web/engine/structure_damage.js web/engine/harbor_damage.js web/engine/harbor_details.js web/engine/harbor_layout.json web/engine/renderer.js web/engine/flashlight.js web/engine/physics.js web/engine/architecture.js web/engine/xr.js web/engine/room_decor.js web/engine/hotel_room.js web/engine/hotel_layout.json web/engine/hotel_reference.json web/engine/shotfx.js web/engine/impact_marks.js web/engine/display_prop.js web/engine/wall_layout.js web/engine/wall_mesh.js web/engine/hand_mesh.js web/engine/avatar_hands.js web/engine/portal_door.js web/engine/optional_asset.js web/engine/hotel_lobby.js web/engine/lobby_layout.js web/engine/lobby_layout.json web/engine/hotel_connections.js web/engine/character.js web/engine/character_options.json web/engine/realistic_character.js web/engine/rocketbox_look.js web/engine/rocketbox_manifest.json web/engine/room_customization.js web/engine/avatar_room_pose.js web/engine/free_world.js web/engine/village.js web/engine/village_damage.js web/engine/village_landscape.js web/engine/village_interior.js web/engine/house_finish.js web/engine/combat_visual.js web/engine/wound_detail.js web/engine/free_weather.js web/engine/free_terrain.js web/engine/free_nature.js web/engine/free_vegetation.js web/engine/free_traffic.js web/engine/street_models.js web/engine/model_fit.js web/engine/noodle_shop.js web/engine/hospital_shell.js web/engine/free_world_layout.json ./
COPY web/engine/startup_assets.js web/engine/tactical_ops.js web/engine/tactical_office_visual.js web/engine/tactical_ops_math.js web/engine/tactical_layout.json web/engine/tactical_online.js web/engine/npc_pbr_lighting.js web/engine/npc_skin_palette.js web/engine/world_gpu_timer.js web/engine/world_render_pass.js ./
COPY web/engine/grass_sites.js web/engine/grass_tracks.js web/engine/grass_field.js ./
COPY web/engine/curved_impact.js web/engine/round_objects.json web/engine/world_occlusion.js web/engine/tree_impostors.js web/engine/tree_impostor_atlas.js web/engine/baked_trim.js ./
COPY web/engine/weapon_pack.js web/engine/weapon_pack.json web/engine/weapon_pack_standard.json web/engine/weapon_pack_assets.json web/engine/player_avatar_manifest.json ./
COPY web/engine/aircraft_receivers.js web/engine/aircraft_shadow.js web/engine/lake_surface_shader.js web/engine/public_parks.js web/engine/park_models.js web/engine/power_plant.js web/engine/beach_outfit.js web/engine/beach_volley.js ./
COPY web/engine/wall_layout.json /build/wall_layout.json
COPY web/engine/building_layout.json /build/building_layout.json
COPY web/engine/swimming.js web/engine/cabin_doors.js web/engine/driver_ejection.js web/engine/cabin_cut.js web/engine/construction_work.js web/engine/site_vehicles.js web/engine/town_growth.js web/engine/home_extensions.js web/engine/town_streets.js web/engine/builder_pose.js web/engine/parachute.js web/engine/frontier_sites.js web/engine/frontier_sites.json web/engine/frontier_water.js web/engine/flight.js ./
COPY web/engine/street_finish.js web/engine/vehicle_finish.js web/engine/police_station.js web/engine/custody_room.js web/engine/station_furnishings.js web/engine/fire_station.js web/engine/fire_engine.js web/engine/vehicle_batch.js web/engine/repair_truck.js web/engine/repair_backhoe.js web/engine/suv_detail.js web/engine/weather_cycle.json web/engine/vehicle_crash.js ./
COPY web/engine/avatar_images.js web/engine/service_model_damage.js web/engine/vehicle_damage_progressive.js ./
COPY web/game.js web/index.html web/updater.js web/audio.js web/free-world-transport.js web/free-world-worker.js web/world-preload.js ./
COPY web/world-sync.js web/world-socket.js web/asset-cache.js web/asset-cache-worker.js ./
COPY web/engine/npc_gait_math.js web/engine/npc_gait_client.js web/engine/npc_gait_worker.js web/engine/npc_pose_rig.js web/engine/model_texture_loader.js ./
COPY web/engine/vehicle_prediction.js web/engine/vehicle_collision.js web/engine/world_collision_math.js web/engine/vehicle_physics_client.js web/engine/vehicle_physics_worker.js ./
RUN ./node_modules/.bin/esbuild renderer.js --bundle --platform=browser --format=esm --alias:@dimforge/rapier3d-compat=./node_modules/@dimforge/rapier3d-compat/rapier.es.js --target=es2020 --minify --outfile=/build/renderer.bundle.js && cp node_modules/three/LICENSE /build/THREE-LICENSE.txt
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
RUN python -u download_vegetation.py /build/polyhaven

FROM vegetation-assets AS traffic-assets
COPY scripts/bundle_premium_vehicles.py scripts/download_service_assets.py ./
COPY optional-vehicles/fleet/ /build/optional-vehicles/fleet/
RUN python -u bundle_premium_vehicles.py /build/polyhaven/premium-vehicles /build/optional-vehicles/fleet
COPY optional-weapons/ /build/optional-weapons/
COPY scripts/bundle_weapon_pack.py ./
COPY web/engine/weapon_pack.json web/engine/weapon_pack_standard.json /build/
RUN python -u bundle_weapon_pack.py /build/optional-weapons /build/polyhaven/weapon-pack /build/weapon_pack.json
# New CC0 village assets are qualified by the same native door tests.
COPY scripts/download_modern_buildings.py ./
RUN python -m pip install --no-cache-dir --only-binary=:all: Pillow==12.2.0
COPY optional-city-models/ /build/optional-city-models/
RUN python -u download_modern_buildings.py /build/optional-city-models
RUN python -u download_service_assets.py /build/polyhaven/service-models /build/polyhaven/world-models /build/optional-city-models \
    && rm -rf /build/optional-city-models

# Only the selected, compact detail models enter the runtime.
FROM traffic-assets AS harbor-details
COPY scripts/bundle_harbor_props.py ./
COPY optional-harbor/ /build/optional-harbor/
RUN mkdir -p /build/harbor && cp optional-harbor/pizzeria.glb optional-harbor/tree.glb /build/harbor/ \
    && python -u bundle_harbor_props.py optional-harbor /build/harbor

FROM renderer AS door-converted
COPY --from=traffic-assets /build/polyhaven /build/polyhaven
COPY scripts/convert_door.mjs scripts/building_model_smoke.mjs scripts/hospital_layout.mjs ./
RUN node /build/convert_door.mjs /build/polyhaven /build/node_modules/three/examples/jsm/libs/basis
# Build the native collision/interior profile bank as a production artifact.
# SECOND_LIVE_PROFILE_ONLY disables all smoke assertions and skips visual/damage
# vehicle checks; this is required runtime data, not an automated test gate.
RUN ./node_modules/.bin/esbuild building_model_smoke.mjs --bundle --platform=node --format=esm --alias:@dimforge/rapier3d-compat=./node_modules/@dimforge/rapier3d-compat/rapier.es.js --external:./convert_door.mjs --outfile=/build/native_profiles.bundle.mjs \
    && SECOND_LIVE_PROFILE_ONLY=1 node /build/native_profiles.bundle.mjs /build/polyhaven

# Normalize and validate real vehicle recordings in an isolated build stage.
FROM python:3.13-slim-bookworm AS vehicle-audio
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg && rm -rf /var/lib/apt/lists/*
COPY scripts/download_vehicle_audio.py /tmp/download_vehicle_audio.py
RUN python -u /tmp/download_vehicle_audio.py /build/vehicle-audio

# Compile exact server geometry for the runtime's Python ABI; no compiler
# or third-party native dependency is shipped in the final container.
FROM python:3.13-slim-bookworm AS server-geometry
WORKDIR /src
RUN apt-get update && apt-get install -y --no-install-recommends gcc libc6-dev && rm -rf /var/lib/apt/lists/*
COPY server_geometry.c server_suspension.h ./
COPY scripts/build_server_geometry.py scripts/
RUN python scripts/build_server_geometry.py --output /build/server-geometry \
    && PYTHONPATH=/build/server-geometry python -c "import _server_geometry"

# Game-only runtime; retained player identity uses the standard library.
FROM python:3.13-slim-bookworm
WORKDIR /app
COPY --from=server-geometry /build/server-geometry/ /app/
COPY round_hit.py world_damage.py harbor_fracture.py world_rubble.py police_duty.py police_reserve.py police_transport.py gunfire_evasion.py construction_work.py town_growth.py home_extensions.py household_life.py residential_parking.py public_parking.py frontier.py flight.py server.py updater_api.py wall_damage.py world_capture.py hotel_lobby.py game_accounts.py room_models.py free_world.py police_station.py fire_station.py fire_service.py house_fire.py fire_sites.py service_fire.py world_weather.py free_terrain.py free_traffic.py traffic_flow.py vehicle_handling.py vehicle_dynamics.py vehicle-handling.json vehicle_service.py medical_service.py hospital_damage.py service_damage.py village_maintenance.py village.py village_event.py village_structure.py house_furnishings.py house_routes.py house_routines.py city_life.py park_life.py public_life.py beach_bar.py beach_volley.py beach_match.py public_transit.py village_assets.py /app/
COPY tactical_ops.py world_socket.py world_sync.py drive_input.py free_combat.py vehicle_prediction.py world_impact_store.py /app/
COPY web/ /app/web/
COPY --from=vehicle-audio /build/vehicle-audio /app/web/assets/vehicle-audio
RUN rm -f /app/web/scanner.html /app/web/panorama.html /app/web/capture.js /app/web/capture-flow.js /app/web/capture-quality.js /app/web/capture.css /app/web/panorama.js /app/web/panorama-flow.js /app/web/panorama.css /app/web/device-access.js /app/web/app.js /app/web/style.css /app/web/engine/capture-view.js
COPY --from=renderer /build/renderer.bundle.js /app/web/engine/renderer.bundle.js
COPY --from=renderer /build/THREE-LICENSE.txt /app/web/engine/THREE-LICENSE.txt
COPY --from=renderer /build/vehicle-physics-worker.bundle.js /app/web/engine/vehicle-physics-worker.bundle.js
COPY --from=renderer /build/npc-gait-worker.bundle.js /app/web/engine/npc-gait-worker.bundle.js
COPY --from=renderer /build/browser-basis/ /app/web/engine/basis/
COPY --from=realistic-avatar /build/rocketbox/ /app/web/assets/avatars/data/
COPY docs/AVATAR-LICENSE.txt /app/web/assets/avatars/LICENSE.txt
COPY optional-npcs/ /tmp/optional-npcs/
COPY bundled-npcs/ /tmp/bundled-npcs/
COPY scripts/bundle_npc_assets.py /tmp/bundle_npc_assets.py
RUN python -u /tmp/bundle_npc_assets.py /tmp/optional-npcs /app/web/assets/avatars/data /tmp/bundled-npcs && rm -rf /tmp/optional-npcs /tmp/bundled-npcs /tmp/bundle_npc_assets.py
COPY optional-player-avatars/ /tmp/optional-player-avatars/
COPY scripts/bundle_player_avatars.py /tmp/bundle_player_avatars.py
RUN python -u /tmp/bundle_player_avatars.py /tmp/optional-player-avatars /app/web/assets/avatars/data /app/web/engine/player_avatar_manifest.json && rm -rf /tmp/optional-player-avatars /tmp/bundle_player_avatars.py
COPY --from=door-converted /build/polyhaven /app/web/assets/polyhaven/
# Local detail models overlay the prepared assets without rebuilding them.
COPY optional-vehicles/school-bus/school-bus.glb /app/web/assets/polyhaven/vehicles/
COPY optional-vehicles/titan/titan-lod0.glb optional-vehicles/titan/titan-lod1.glb /app/web/assets/polyhaven/vehicles/
RUN --mount=type=bind,source=optional-vehicles/medical,target=/tmp/medical \
    --mount=type=bind,source=scripts/bundle_medical.py,target=/tmp/bundle_medical.py \
    python /tmp/bundle_medical.py /tmp/medical /app/web/assets/polyhaven/service-models
COPY --from=harbor-details /build/harbor/ /app/web/assets/polyhaven/harbor/
COPY optional-beach/lounger.glb optional-beach/umbrella.glb optional-beach/tiki-bar.glb /app/web/assets/polyhaven/beach/
# Prepare lossless HTTP transport representations outside public asset routes.
COPY scripts/compress_public_assets.py /tmp/compress_public_assets.py
RUN python -u /tmp/compress_public_assets.py /app/web && rm /tmp/compress_public_assets.py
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
VOLUME ["/app/data"]
EXPOSE 8765
CMD ["python", "server.py"]
