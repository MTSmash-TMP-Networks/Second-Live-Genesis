"""Private driver seed for bounded browser prediction.

Authoritative collisions, damage, tire wear and ownership remain server-side.
The browser receives only its own car's replay state; it never submits a pose.
"""
from copy import deepcopy
from vehicle_dynamics import handling
from vehicle_handling import profile

STATE_KEYS = (
    'id', 'assetModel', 'position', 'yaw', 'speed', 'steer', 'hp', 'spawnSeq',
    'collisionShape', 'width', 'height', 'length', 'gear', 'rpm', 'engineLoad',
    'shiftLeft', 'shiftLock', 'shiftSeq', 'directionHold', 'sideSpeed', 'yawRate',
    'slip', 'pitch', 'roll', 'bodyPhysics', 'verticalSpeed', 'pitchRate', 'rollRate',
    'wheelTravel', 'wheelContact', 'airborne', 'traction', 'landSpeed',
    'wheelSkid', 'wheelSpin', 'wheelLock', 'wheelRoll', 'wheelSurface',
    'wheelBurst', 'wheelHeat', 'tireBurstSeq', 'steerAngle', 'skidRoad',
    'impactSeq', 'explosionSeq',
)


def prediction_packet(car, ack, simulation_time):
    if (not car or car.get('owner') is None or car.get('towed') or
            car.get('hp', 0) <= 0 or car.get('sinkingAt') is not None or
            car.get('constructionMachine') or car.get('kind')=='tank' or car.get('serviceState') or
            car.get('contactVelocity')):
        return None
    state = {key: deepcopy(car[key]) for key in STATE_KEYS if key in car}
    # Do not expose host monotonic timestamps. The drivetrain only needs the
    # boolean condition, not when this server started or the fire began.
    state['burning'] = car.get('fireAt') is not None
    return {'version': 1, 'vehicleId': car['id'], 'time': simulation_time,
            'ack': ack, 'input': list(car.get('input', [0., 0.])),
            'handbrake': bool(car.get('handbrake')),
            'profile': list(profile(car)), 'handling': dict(handling(car)),
            'state': state}
