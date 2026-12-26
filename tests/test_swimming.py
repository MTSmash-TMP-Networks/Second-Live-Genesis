"""Surface swimming over the actual saved elevation and water grids."""
import tempfile
import unittest

from free_world import FreeWorld, SWIM
from game_accounts import DEFAULT_AVATAR
from world_capture import CaptureError


class SwimmingTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        root=tempfile.TemporaryDirectory()
        cls.addClassCleanup(root.cleanup)
        cls.now=100.
        cls.world=FreeWorld(root.name,lambda:cls.now,wall=lambda:0.)
        cls.addClassCleanup(cls.world.stop_simulation)
        cls.world._simulation_active=True
        for slot,name in enumerate(('swimmer','observer'),1):
            cls.world.enter(name,dict(slot=slot,nickname=name,avatar=DEFAULT_AVATAR))
        cls.row=cls.world.players['swimmer']

    def move(self,x,z,**kw):
        SwimmingTests.now+=.08
        self.world.players['observer']['seen']=self.now
        p=[x,self.world.swim_floor(x,z),z]
        return self.world.request('swimmer',dict(action='walk_sync',position=p,yaw=0.,
            life=self.row['life'],lease=self.row['lease'],**kw))

    def test_wade_swim_and_leave_both_banks(self):
        for x,start,stop in ((-42.,-94.,-80.),(64.,62.,82.),(107.,-41.,-23.)):
            w=self.world
            self.row.update(position=[x,w.swim_floor(x,start),start],move_at=self.now)
            self.assertFalse(w.swimming(self.row))
            wading=swimming=0
            for i in range(1,round((stop-start)*10)+1):
                z=start+i*.1
                packet=self.move(x,z)
                self.assertFalse(packet['corrected'],(x,z,packet))
                level=w.terrain.water(x,z)
                if not level:continue
                if packet['swimming']:
                    swimming+=1
                    self.assertTrue(.22<packet['position'][1]+1.65-level<.50)
                else:wading+=1
            self.assertGreater(wading,4)
            self.assertGreater(swimming,10)
            self.assertFalse(w.swimming(self.row))

    def test_surface_authority_and_remote_pose(self):
        w=self.world
        y=w.swim_floor(201.,0.)
        self.row.update(position=[201.,y,0.],move_at=self.now)
        out=self.move(201.1,0.,weapon='pistol',stance='crouch',jumpTime=.6,swimming=False)
        self.assertTrue(out['swimming'])
        self.assertIsNone(self.row['weapon'])
        self.assertEqual(self.row['stance'],'walk')
        for compact in (True,False):
            peer=w.peer_snapshot('observer',compact)[0]
            self.assertTrue(peer['swimming'])
            self.assertEqual(peer['jumpTime'],0.)
        with self.assertRaises(CaptureError):
            w.pulse('swimmer',self.row,dict(weapon='punch',direction=[1.,0.,0.]),self.now)
        for h in (y+.2,y-.2):
            self.assertTrue(w.update(self.row,dict(position=[201.1,h,0.],yaw=0.,life=1),self.now+.1))
            self.assertEqual(self.row['correctionReason'],'swim-height')
        self.assertFalse(self.move(201.1+SWIM['fast']*.08,0.,stance='sprint')['corrected'])
        self.assertTrue(self.move(203.,0.)['corrected'])
        self.assertEqual(self.row['correctionReason'],'movement-limit')
        self.assertFalse(w.swimming(dict(position=[201.,0.,0.])))
        self.assertFalse(w.swimming(dict(position=[0.,.4,-90.])))
        self.assertFalse(w.swimming(dict(position=[201.,y,0.],vehicle='car-1')))
