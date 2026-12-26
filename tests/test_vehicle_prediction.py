import copy
import json
import math
from pathlib import Path
import shutil
import subprocess
import unittest

from vehicle_dynamics import HANDLING, suspension_step
from vehicle_handling import PROFILES, drive_step, reset_motion
from vehicle_prediction import prediction_packet

ROOT = Path(__file__).resolve().parents[1]

class Plane:
    def __init__(self, values): self.values = values
    def height(self, x, z):
        sx, sz, wave = self.values
        return sx*x+sz*z+wave*math.sin(x*.7)*math.cos(z*.4)


def parity_fixture():
    drive = []
    body = []
    for index, (model, profile) in enumerate(PROFILES.items()):
        h = HANDLING[model]
        for case in range(12):
            c = {'id': 'car-1', 'assetModel': model, 'owner': 'secret-player',
                 'position': [2., .085, 1.], 'yaw': -.7+case*.12, 'speed': [-3., 0., 8., 21.][case % 4],
                 'steer': -.25, 'hp': 35 if case == 8 else 100,
                 'spawnSeq': 0, 'bodyPhysics': case % 2 == 0}
            reset_motion(c)
            c.update(speed=[-3., 0., 8., 21.][case % 4], sideSpeed=.3, yawRate=-.15, steer=-.25,
                     gear=case % 5, shiftLeft=.2 if case == 4 else 0.,
                     shiftLock=.1, directionHold=.08 if case == 1 else 0.,
                     wheelSkid=[.2,.1,.4,.3], wheelHeat=[.4,.4,.99,.99],
                     wheelBurst=[case == 5, False, False, case == 8])
            c.update(bodyPhysics=case % 2 == 0, airborne=case == 11,
                     traction=.5 if case == 10 else 1., wheelContact=[True,True,case != 10,case != 11])
            if case == 8: c['fireAt'] = 1.
            args = [1. if case % 3 != 0 else -.8, -.8 if case % 2 else .6, case in (3,7), .05]
            options = {'surface': 1., 'emergency': case == 9, 'grade': [-.4,0.,.5][case % 3],
                       'surfaces': ['asphalt', 'grass' if case == 5 else 'asphalt', 'gravel', 'dirt']}
            source = copy.deepcopy(c)
            source['burning'] = c.get('fireAt') is not None
            result = drive_step(c, *args, **options)
            expected = {key: value for key, value in c.items() if key != 'fireAt'}
            drive.append({'name': f'{model}/{case}', 'state': source, 'args': args,
                          'profile': profile, 'handling': h, 'options': options,
                          'result': result, 'expected': expected})
        for case in range(5):
            values = [(0.,0.,0.),(.08,.15,0.),(-.3,.6,0.),(.1,-.4,.15),(0.,0.,.3)][case]
            terrain = Plane(values)
            pos = [2., terrain.height(2., 1.)+.085+(1. if case == 4 else 0.), 1.]
            c = {'assetModel': model, 'position': pos, 'speed': 8., 'yaw': .5,
                 'pitch': -.2, 'roll': .07, 'bodyPhysics': case > 0,
                 'verticalSpeed': -1. if case == 4 else .1, 'pitchRate': -.05, 'rollRate': .1}
            args = [pos, 2.2, .8, .53, .05, 2.3, -1.5, .5]
            result = suspension_step(c, terrain, *args)
            body.append({'name': f'{model}/body{case}', 'state': c, 'args': args,
                         'terrain': values, 'handling': h, 'result': result})
    return {'drive': drive, 'body': body, 'profile': PROFILES['grand-tourer'], 'handling': HANDLING['grand-tourer']}


class PredictionPacketTests(unittest.TestCase):
    def test_driver_seed_is_private_bounded_state(self):
        car = {'id':'car-1','assetModel':'grand-tourer','owner':'secret-player','ownerLife':3,
               'inputAt':12345.,'fireAt':12340.,'position':[1.,.085,2.],'yaw':0.,'speed':2.,
               'hp':90,'input':[1.,0.],'collisionShape':{'size':[2.,1.5,4.5]},'avatar':{'secret':'profile'}}
        value = prediction_packet(car, 9, 100.)
        self.assertEqual(value['ack'], 9)
        self.assertTrue(value['state']['burning'])
        self.assertNotIn('secret', json.dumps(value))
        self.assertNotIn('inputAt', value['state'])
        self.assertNotIn('fireAt', value['state'])
        value['state']['position'][0] = 100
        value['state']['collisionShape']['size'][0] = 8
        self.assertEqual(car['position'][0], 1.)
        self.assertEqual(car['collisionShape']['size'][0], 2.)
        for extra in ({'owner':None},{'towed':True},{'hp':0},{'sinkingAt':0.},{'constructionMachine':True},{'contactVelocity':[1.,0.]},{'serviceState':'repairing'}):
            self.assertIsNone(prediction_packet({**car, **extra}, 9, 100.))

    @unittest.skipUnless(shutil.which('node'), 'Node is only needed for cross-language solver parity')
    def test_javascript_matches_authoritative_drivetrain_and_suspension(self):
        result = subprocess.run(['node', 'scripts/vehicle_prediction_smoke.mjs', '--parity'],
                                cwd=ROOT, input=json.dumps(parity_fixture()), text=True,
                                capture_output=True, timeout=30)
        self.assertEqual(result.returncode, 0, result.stdout+'\n'+result.stderr)
        self.assertIn(f'{len(PROFILES)*12} drivetrain cases and {len(PROFILES)*5} suspension cases', result.stdout)


if __name__ == '__main__': unittest.main()
