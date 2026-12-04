"""Fast hit acknowledgement and nearby damage relay without full world snapshots."""
from collections import deque
import threading
import unittest

from free_world import FreeWorld


class RealtimeHitFeedbackTests(unittest.TestCase):
    def world(self):
        world=FreeWorld.__new__(FreeWorld)
        world.lock=threading.RLock()
        world.clock=lambda:100.
        world._simulation_active=True
        world.revision=41
        world.shot_sequence=5
        world.shot_events=deque(maxlen=256)
        row={'slot':7,'lease':'test-lease','life':1,'seat':None,'vehicle':None,
             'position':[0.,0.,0.],'score':0}
        world.member=lambda *_args:row
        return world,row

    def test_fast_shot_includes_confirmed_damage_without_snapshot(self):
        world,row=self.world()
        mark={'id':22,'target':'wall:1','kind':'building','object':'wall',
              'origin':[0,1.58,0],'direction':[1,0,0],'distance':2.,'severity':1}
        world.pulse=lambda *_args:('Treffer',{
            'origin':[0.,1.58,0.],'direction':[1.,0.,0.],'distance':2.,'impact':True,
            'impactMark':mark,'worldDamage':{'kind':'building','id':'wall','index':1,'stage':2}})
        result=world.request('shooter',{'action':'pulse','weapon':'pistol',
                                       'lease':'test-lease','life':1,'fast':True})
        shot=result['shot']
        self.assertEqual(shot['worldRevision'],41)
        self.assertEqual(shot['eventSequence'],6)
        self.assertEqual(shot['worldDamage']['stage'],2)
        self.assertEqual(shot['impactMark']['id'],22)
        self.assertNotIn('scenery',result)
        self.assertNotIn('hospital',result)
        self.assertEqual(world.shot_events[-1]['damage']['worldDamage']['stage'],2)

    def test_compact_relay_filters_acknowledged_and_out_of_range_events(self):
        world,row=self.world()
        common={'slot':8,'weapon':'pistol','at':99.95,
                'shot':{'origin':[1.,1.5,0.],'direction':[1.,0.,0.],
                        'distance':2.,'impact':True}}
        world.shot_events.extend([
            {'seq':1,**common},
            {'seq':2,**common,'slot':7},
            {'seq':3,**common,'shot':{**common['shot'],'origin':[400,1,0]}},
            {'seq':4,**common,'damage':{'worldRevision':41,'worldDamage':{'kind':'tree','id':'t','hp':0}}}])
        world.shot_sequence=4
        packet=world.compact_shot_events(row,1,100.)
        self.assertEqual([x['seq'] for x in packet['shotEvents']],[4])
        self.assertEqual(packet['shotEvents'][0]['damage']['worldDamage']['hp'],0)
        self.assertEqual(packet['shotCursor'],4)
        self.assertFalse(world.compact_shot_events(row,4,100.)['shotEvents'])


if __name__ == '__main__':
    unittest.main()
