"""Cross-check authoritative impacts, collision, saves and restoration."""
import tempfile
import unittest
from unittest.mock import patch

import fire_sites
import free_combat as combat
from free_world import FreeWorld, chair_pose
from game_accounts import DEFAULT_AVATAR


class WorldDamageTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = tmp.name
        self.now = 100.
        self.load()

    def load(self, profiles=None, *, isolated=True):
        self.world = w = FreeWorld(self.root, lambda: self.now, wall=lambda: 0., native_buildings=profiles)
        self.addCleanup(w.stop_simulation)
        w._simulation_active = True
        w.enter('p', dict(slot=1, nickname='P', avatar=DEFAULT_AVATAR))
        self.actor = w.players['p']
        self.actor.update(shield=0., position=[-65., .075, -49.], weapon='launcher')
        if isolated:
            w.traffic.cars.clear()
            w.village.npcs.clear()
        self.damage = w.world_damage
        return w

    def fire(self, origin, ray, key, weapon='launcher'):
        w = self.world
        shot, contact = w._trace_shot('p', weapon, origin, ray)
        self.assertTrue(contact.entity, contact.kind)
        self.assertEqual(self.damage.key(contact.entity), key, contact.entity['id'])
        if weapon == 'launcher':
            combat.launch(w, 'p', self.actor, shot, contact, self.now)
            self.now += shot['flight']
            combat.settle_blasts(w, self.now)
        else:
            w._apply_contact('p', self.actor, weapon, shot, contact, self.now)
            self.assertEqual(shot['worldDamage']['id'], key)
            return shot['worldDamage']

    def collision_ids(self):
        return {p['id'] for p in self.world.scene_packet()['buildings'] if not p.get('collisionInactive')}

    def test_pizzeria_shares_hit_points_and_repairs_only_when_safe(self):
        w = self.world
        key = 'harbor:4'
        parts = self.damage.groups[key]['parts']
        ids = {p['id'] for p in parts}
        self.assertGreater(len(ids), 1)
        self.assertTrue(ids <= self.collision_ids())
        epoch = w.scene_packet()['epoch']
        self.assertFalse(ids.intersection(w.street_damage_snapshot()))
        for hp in (59, 18, 0):
            self.fire([21., 6., 245.], [0., 0., 1.], key)
            snapshot = w.window_snapshot(w.revision)['streetFurniture']
            self.assertEqual({snapshot[i] for i in ids}, {hp})
            # A breach is physical, so even a surviving facade gets a new
            # collision packet. Only the severed bay above the second hit falls.
            self.assertNotEqual(epoch, w.scene_packet()['epoch'])
            epoch = w.scene_packet()['epoch']
            if hp:
                through, contact = w._trace_shot('p','rifle',[21.,6.,245.],[0.,0.,1.])
                self.assertEqual(self.damage.key(contact.entity), key)
                self.assertAlmostEqual(through['distance'], 7.73+(2.65 if hp==59 else 5.3))
                upper = w._trace_shot('p','rifle',[21.,10.,245.],[0.,0.,1.])[0]
                self.assertAlmostEqual(upper['distance'], 7.73+(0 if hp==59 else 1.35))
                side = w._trace_shot('p','rifle',[17.,10.,245.],[0.,0.,1.])[0]
                self.assertAlmostEqual(side['distance'], 7.73)
                self.assertTrue(ids <= self.collision_ids())
            else:
                self.assertNotIn(key, self.damage.fractures)
        self.assertFalse(ids & self.collision_ids())
        self.assertFalse(any(p['id'] in ids for p in w.solid_rows()))
        w = self.load()
        self.assertFalse(ids & self.collision_ids())
        target = next(t for t in w.maintenance.targets() if t['part']['id'] == key)
        self.assertEqual(target['source'], 'world')
        b, s = min(parts, key=lambda p:p['bounds'][0][1])['bounds']
        self.actor['position'] = [b[0]+s[0]/2, b[1], b[2]+s[2]/2]
        self.assertFalse(w.maintenance.repair(target))
        self.actor['position'] = [20., 0., 245.]
        self.assertTrue(w.maintenance.repair(target))
        self.assertTrue(ids <= self.collision_ids())
        self.assertFalse(ids.intersection(self.load().street_damage_snapshot()))

    def test_breach_walk_reload_and_safe_repair(self):
        w = self.world
        key = 'harbor:0'
        pos = [-60., .075, 254.]
        self.assertTrue(w.blocked(pos))
        origin, ray = [-60., 1.4, 245.], [0., 0., 1.]
        shot, contact = w._trace_shot('p','launcher',origin,ray)
        self.assertEqual(shot['surface'], 'concrete')
        combat.launch(w, 'p', self.actor, shot, contact, self.now)
        self.assertEqual(shot['explosion']['surface'], 'concrete')
        self.assertTrue(w.blocked(pos))
        self.now += shot['flight']
        combat.settle_blasts(w, self.now)
        self.assertFalse(w.blocked(pos))
        packet = w.window_snapshot(w.revision)['worldFractures']
        self.assertEqual(packet[key]['point'], [-60.,1.4,253.])
        self.assertEqual(len(packet[key]['cuts']), 1)
        self.assertEqual(w.snapshot('p',self.actor)['worldFractures'],packet)
        w = self.load()
        self.assertEqual(self.damage.fractures, packet)
        for z in (252.,253.,254.,255.):
            self.assertFalse(w.blocked([-60.,.075,z]))
        self.assertTrue(w.blocked([-56.,.075,254.]))
        self.assertTrue(w.blocked([-60.,.075,256.]))
        self.assertTrue(any(i.startswith(key+':piece:') for i in self.collision_ids()))
        self.actor['position'] = pos
        self.assertFalse(self.damage.repair(key))
        self.actor['position'] = origin
        self.crew_repairs(key, [-60.,0.,247.])
        self.assertTrue(w.blocked(pos))
        self.assertFalse(w.window_snapshot(w.revision)['worldFractures'])
        self.assertFalse(any(i.startswith(key+':piece:') for i in self.collision_ids()))
        self.assertFalse(any(i.startswith(key+':piece:') for i in self.damage.owners))
        self.assertFalse(self.load().world_damage.fractures)

    def test_hotel_impact_point_without_geometry_churn_then_breach(self):
        w = self.world
        key = self.damage.hotel
        origin, ray = [1.,7.,245.], [0.,0.,1.]
        epoch = w.scene_packet()['epoch']
        feedback = self.fire(origin, ray, key, 'rifle')
        self.assertEqual(feedback['fracture'], {'point':[1.,7.,254.], 'cuts':[]})
        self.assertEqual(w.scene_packet()['epoch'], epoch)
        self.fire(origin, ray, key)
        self.assertTrue(self.damage.hotel_open)
        self.assertTrue(self.damage.fractures[key]['cuts'])
        self.assertFalse(feedback['fracture']['cuts'])
        self.assertNotEqual(w.scene_packet()['epoch'], epoch)

    def test_airport_base_bridge_park_and_street(self):
        for key, origin, ray in (
                ('airport:hangar-back:0', [-42.,2.,-130.], [0.,0.,1.]),
                ('base:fence:0', [50.,1.4,105.], [0.,0.,1.]),
                ('bridge:bridge-rail:0', [0.,1.,-90.], [-1.,0.,0.]),
                ('park-central:bench-0', [-19.,.5,-24.], [1.,0.,0.])):
            with self.subTest(key=key):
                self.fire(origin, ray, key)
                ids = {p['id'] for p in self.damage.groups[key]['parts']}
                hp = 59 if key.startswith('airport:') else 0
                self.assertEqual({self.world.street_damage_snapshot()[i] for i in ids}, {hp})
                self.assertEqual(bool(ids & self.collision_ids()), bool(hp))
        tree = 'harbor-tree:0'
        self.fire([-49.,1.,249.], [0.,0.,1.], tree, 'pistol')
        hp = self.world.street_damage_snapshot()[tree]
        self.assertTrue(0 < hp < 100)
        w = self.load()
        self.assertEqual(w.street_damage_snapshot()[tree], hp)
        self.assertTrue(w.vehicle_damage_street([-49.,0.,251.], 0., 14.))
        self.assertNotIn(tree, self.collision_ids())

    def test_shooter_receives_deck_and_tower_ids_in_one_hit(self):
        feedback = self.fire([4.,44.,310.], [1.,0.,0.], 'harbor:11', 'rifle')
        self.assertEqual(set(feedback['ids']), {'harbor:11', 'harbor-deck:11'})
        for key in feedback['ids']:
            self.assertEqual(self.world.street_damage_snapshot()[key], feedback['hp'])

    def test_hotel_retains_safe_exit_and_evacuation(self):
        w = self.world
        self.assertTrue(self.damage.hotel_open)
        key = self.damage.hotel
        group = self.damage.groups[key]
        self.damage.hit(group['parts'][0], 500, 'launcher', self.now)
        self.assertFalse(self.damage.hotel_open)
        self.assertFalse(w.blocked(w.hotel_arrival()))
        line = w.public_transit.express
        w.traffic.cars[line.car['id']] = line.car
        a, b = [n for n in line.guests.riders if n['busState']=='hotel']
        line.guests.tick(self.now)
        self.assertEqual(a['busState'],'leaving')
        self.assertIn(a, w.village.npcs)
        self.assertTrue(b['evacuating'])
        self.assertTrue(self.damage.repair(key))
        self.assertTrue(self.damage.hotel_open)

    def test_destroyed_seat_releases_guest_and_net_blocks_match(self):
        w = self.world
        chair = w.village.park_parts['beach-east:lounger-1']
        x, _, z = chair_pose(chair)['position']
        self.actor['position'] = [x, w.village.walk_height(x,z-.88), z-.88]
        self.assertEqual(w.sit(self.actor, {'id':chair['id']}, self.now), 'Hinlegen')
        self.damage.hit(chair, 130, 'launcher', self.now)
        self.assertFalse(self.actor.get('seat'))
        self.assertNotIn(chair['id'], self.collision_ids())
        for key in ('beach-east:bar','beach-east:volley-net'):
            group = self.damage.groups[key]
            self.assertGreater(len(group['parts']), 1)
            self.damage.hit(group['parts'][-1], 500, 'launcher', self.now)
            self.assertEqual({p['hp'] for p in group['parts']}, {0})
            if key == 'beach-east:bar':
                self.assertTrue(self.damage.repair(key))
        match = w.public_life.match
        w.village.weather.update(temperature=15., storm=0., cover=0., wetness=0.)
        with patch.object(match, 'begin') as begin:
            match.update(self.now+30., 12., w.players, 0., set())
            begin.assert_not_called()
            self.assertTrue(self.damage.repair('beach-east:volley-net'))
            match.update(self.now+35., 12., w.players, 0., set())
            begin.assert_called_once()

    def test_frontier_bar_and_tower_openings_survive_restart(self):
        w = self.world
        cases = [
            ('airport:hangar-back:0',[-42.,2.,-130.],[0,0,1],[-42.,.075,-125.4]),
            ('base:barracks:9',[49.,1.4,121.],[0,0,-1],[49.,.075,116.5]),
            ('beach-east:bar',[130.,1.6,64.],[1,0,0],[134.64,.72,64.]),
            ('airport:tower:6',[-9.,2.,-125.],[0,0,1],[-9.,.075,-111.5]),
            ('harbor:11',[4.,44.,310.],[1,0,0],None),
        ]
        for key,origin,ray,pos in cases:
            with self.subTest(key=key):
                before = w._trace_shot('p','rifle',origin,ray)[0]['distance']
                if pos:self.assertTrue(w.blocked(pos))
                old = w.scene_packet()['epoch']
                self.fire(origin,ray,key)
                self.assertNotEqual(w.scene_packet()['epoch'],old)
                after = w._trace_shot('p','rifle',origin,ray)[0]['distance']
                self.assertGreater(after,before+.7)
                if pos:self.assertFalse(w.blocked(pos))
        saved = self.damage.fractures
        w = self.load()
        self.assertEqual(self.damage.fractures,saved)
        for key,origin,ray,pos in cases:
            with self.subTest(key=key):
                if pos:
                    self.assertFalse(w.blocked(pos))
                    self.actor['position'] = pos
                    self.assertFalse(self.damage.repair(key))
                    self.actor['position'] = [-65.,.075,-49.]
                self.assertTrue(self.damage.repair(key))
                self.assertNotIn(key,self.damage.fractures)
                if pos:self.assertTrue(w.blocked(pos))

    def test_broken_prison_gate_stays_open_across_lock_packets(self):
        from police_station import set_cell_locked
        w = self.world
        self.assertTrue(set_cell_locked(w,0,True))
        first,other = (w.police_parts[i] for i in w.police_station['cells'])
        x,y,z = point = [a+s*.5 for a,s in zip(*first['bounds'])]
        self.assertTrue(w.blocked([x,.09,z]))
        self.damage.hit(first,130,'launcher',self.now,point=point)
        for locked in (True,False,True):
            self.assertTrue(set_cell_locked(w,0,locked))
            self.assertNotIn(first['id'],self.collision_ids())
            self.assertIn(other['id'],self.collision_ids())
            self.assertFalse(w.blocked([x,.09,z]))
        self.assertTrue(self.damage.repair('police'))
        self.assertTrue(w.blocked([x,.09,z]))
        self.assertIn(first['id'],self.collision_ids())

    def test_scorched_station_breach_waits_for_pedestrian(self):
        import house_fire
        w = self.world
        key = 'firehouse'
        self.fire([-28.,2.,132.],[1.,0.,0.],key)
        house_fire.extinguish(w,key,self.now)
        w = self.load()
        self.actor['position'] = [-25.9,.09,132.]
        self.assertFalse(w.blocked(self.actor['position']))
        self.assertFalse(fire_sites.rebuild(w,key,self.now))
        self.assertIn(key,w.building_scars)
        self.actor['position'] = [-33.,.09,132.]
        self.assertTrue(fire_sites.rebuild(w,key,self.now))
        self.assertNotIn(key,self.damage.fractures)
        self.assertTrue(w.blocked([-25.9,.09,132.]))
        self.assertNotIn(key,self.load().world_damage.fractures)

    def test_repeated_direct_impacts_collapse_stations_before_fire_timeout(self):
        w = self.world
        for key, origin in (('police',[-27.,2.,85.]), ('firehouse',[-28.,2.,132.])):
            # Aim at remaining wall, not through the previous opening.
            for hp,offset in zip((71,42,13,0),(0.,-5.7,5.7,3.)):
                current = [origin[0],origin[1],origin[2]+offset]
                self.fire(current, [1.,0.,0.], key)
                through = w._trace_shot('p','rifle',current,[1.,0.,0.])[0]
                self.assertGreater(through['distance'],2.5)
                self.assertEqual(key in self.damage.fractures,hp>0)
                self.assertEqual(w.street_damage_snapshot()[key], hp)
                self.assertEqual(key in w.house_fires, hp > 0)
                self.assertEqual(key in w.building_ruins, hp == 0)
        w = self.load()
        for key in ('police','firehouse'):
            self.assertEqual(w.street_damage_snapshot()[key], 0)
            self.assertIn(key, w.building_ruins)
            self.assertTrue(fire_sites.rebuild(w, key, self.now))
            self.assertNotIn(key, w.street_damage_snapshot())

    def test_builders_restart_broken_project_after_restart_and_keep_road(self):
        def until(phase):
            for _ in range(4000):
                if g.active and g.active['phase'] == phase and g.colliders:
                    return
                self.now += .05
                self.actor['seen'] = self.now
                g.tick(self.now,.05)
                for n in g.workers.values():
                    g.step(n,self.now,.05)
            self.fail(g.public)
        g = self.world.growth
        until('frame')
        part, = g.colliders
        roads = g.active['roadCount']
        self.damage.hit(part, 130, 'launcher', self.now)
        self.assertNotIn(part['id'], self.collision_ids())
        w = self.load()
        g = w.growth
        self.assertEqual(w.street_damage_snapshot()[part['id']], 0)
        self.assertFalse(g.colliders)
        until('foundation')
        self.assertNotIn(part['id'], w.street_damage_snapshot())
        self.assertIn(part['id'], self.collision_ids())
        self.assertEqual(g.active['roadCount'], roads)
        until('frame')

    def test_splash_falloff_uses_intact_cover(self):
        w = self.world
        # The barracks are within blast range but shielded by the fence
        # until the first impact finishes removing that cover.
        self.fire([50.,1.4,105.], [0.,0.,1.], 'base:fence:0')
        key = 'base:barracks:9'
        self.assertNotIn(key, w.street_damage_snapshot())
        point = [50.,1.4,107.13]
        combat._blast(w, 'p', self.actor, point, [50.,1.4,105.], [0.,0.,1.], None, self.now)
        indirect = w.street_damage_snapshot()[key]
        self.assertTrue(38 < indirect < 100)
        self.assertEqual(indirect, self.load().street_damage_snapshot()[key])

    def test_repair_crew_walks_to_park_and_replaces_missing_bench(self):
        key = 'park-central:bench-0'
        self.fire([-19.,.5,-24.], [1.,0.,0.], key)
        self.crew_repairs(key, [-20.,0.,-24.])

    def crew_repairs(self, key, position):
        w = self.world
        worker = w.public_life.pedestrian(-452, 'Crew', 4, 1, position, None)
        w.village.npcs.append(worker)
        repair = False
        for _ in range(20*70):
            self.now += .05
            self.actor['seen'] = self.now
            w.maintenance.schedule(self.now)
            w.maintenance.step(worker, self.now, .05)
            repair |= worker['activity'] == 'repair'
            if key not in w.street_damage_snapshot():
                break
        self.assertTrue(repair, w.maintenance.snapshot())
        self.assertNotIn(key, w.street_damage_snapshot())
        self.assertIn(key, self.collision_ids())

    def test_construction_breach_cuts_support_and_survives_new_work(self):
        from village_structure import prism_ray
        sizes = {'construction-frame': [29.,21.,20.], 'construction-cabin': [10.,5.,4.],
                 'construction-fence': [3.45,2.,.15], 'construction-excavator': [3.,3.,5.]}
        models = {k: dict(size=v, scale=1., nativeHash=k) for k,v in sizes.items()}
        models['construction-excavator']['operatorEye'] = [0.,2.,0.]
        slab = [[-14.5,3.8,-10.],[29.,.18,20.]]
        models['construction-frame']['collisionGroups'] = [dict(bounds=slab, pieces=[dict(bounds=slab)])]
        profiles = {'construction':models}
        w = self.load(profiles)
        frame = self.damage.groups['construction']['parts'][0]
        x,_,z = frame['position']
        origin,ray = [x,6.,z],[0.,-1.,0.]
        self.assertGreater(w.village.walk_height(x,z,4.),3.8)
        self.fire(origin,ray,'construction')
        self.assertLess(w.village.walk_height(x,z,4.),1.)
        self.assertGreater(w.village.walk_height(x+6.,z,4.),3.8)
        w.site_work.install()
        def slab_row():
            return next(p for p in w.village.construction_solids() if ':tile:' in p['id'])
        self.assertGreater(prism_ray(origin,ray,slab_row(),10),10)
        w = self.load(profiles)
        self.assertLess(w.village.walk_height(x,z,4.),1.)
        self.assertGreater(prism_ray(origin,ray,slab_row(),10),10)
        self.assertEqual(self.damage.key(slab_row()),'construction')
        self.assertIn('construction',w.house_fires)

    def test_native_construction_vehicles_and_tiles_persist_across_restart(self):
        sizes = {'construction-frame': [29.,21.,20.], 'construction-cabin': [10.,5.,4.],
                 'construction-fence': [3.45,2.,.15], 'construction-excavator': [3.,3.,5.]}
        models = {k: dict(size=v, scale=1., nativeHash=k) for k,v in sizes.items()}
        models['construction-excavator']['operatorEye'] = [0.,2.,0.]
        slab = [[-14.5,0.,-10.], [29.,.015,20.]]
        models['construction-frame']['collisionGroups'] = [dict(bounds=slab, pieces=[dict(bounds=slab)])]
        profiles = {'construction': models}
        w = self.load(profiles)
        crane = self.damage.groups['site-equipment:0']['parts']
        self.assertEqual(len(crane), 4)
        self.assertTrue(w.site_work.safe())
        self.damage.hit(crane[-1], 130, 'launcher', self.now)
        self.assertFalse(w.site_work.safe())
        self.assertFalse({p['id'] for p in crane} & self.collision_ids())
        self.assertIn('site-equipment:3', self.collision_ids())
        w = self.load(profiles)
        self.assertFalse(w.site_work.safe())
        self.assertTrue(self.damage.repair('site-equipment:0'))
        self.assertTrue(w.site_work.safe())
        w.site_work.install()
        wall = w.village.construction['colliders'][-1]
        self.assertEqual(self.damage.key(wall), 'construction')
        self.damage.hit(wall, 500, 'launcher', self.now)
        self.assertIn('construction', w.building_ruins)
        self.assertNotIn(wall['id'], self.collision_ids())
        self.assertTrue(fire_sites.rebuild(w, 'construction', self.now))
        self.assertIn(wall['id'], self.collision_ids())

    def test_truck_crew_restores_bridge_rail_and_returns_to_depot(self):
        w = self.load(isolated=False)
        self.actor['position'] = [90., 0., 90.]
        crew = w.maintenance
        crew.tick(self.now)
        key = 'bridge:bridge-rail:0'
        self.damage.hit(self.damage.groups[key]['parts'][0], 130, 'launcher', self.now)
        phases = set()
        for _ in range(20*150):
            self.now += .05
            self.actor['seen'] = self.now
            crew.tick(self.now)
            for n in crew.transport.members:
                if n in w.village.npcs:
                    crew.step(n, self.now, .05)
            phases.add(crew.snapshot()['phase'])
            if key not in self.damage.damaged and crew.transport.phase == 'idle':
                break
        self.assertTrue({'driving', 'walking', 'repairing', 'returning'} <= phases)
        self.assertEqual(crew.transport.phase, 'idle')
        self.assertTrue(crew.transport.aboard())
        self.assertIn(key, self.collision_ids())

    def test_all_frontier_and_park_colliders_removed_and_restored_together(self):
        w = self.world
        parts = [*w.frontier_parts, *w.village.park_parts.values()]
        ids = {p['id'] for p in parts}
        self.assertTrue(ids <= self.collision_ids())
        pending = set()
        for part in parts:
            group = self.damage.key(part)
            self.assertTrue(group, part['id'])
            if group not in pending:
                self.assertEqual(self.damage.hit(part, 500, 'launcher', self.now, pending), (group,0))
        self.damage.save(pending)
        self.assertFalse(ids & self.collision_ids())
        w = self.load()
        self.assertEqual(w.street_damage_snapshot(), dict.fromkeys(ids, 0))
        self.assertFalse(ids & self.collision_ids())
        for key in pending:
            self.assertTrue(self.damage.repair(key), key)
        self.assertTrue(ids <= self.collision_ids())
        self.assertFalse(w.street_damage_snapshot())
