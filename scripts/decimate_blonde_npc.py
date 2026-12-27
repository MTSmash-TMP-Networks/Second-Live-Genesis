import bpy,sys
from pathlib import Path
src,dst=sys.argv[sys.argv.index('--')+1:]
bpy.ops.object.select_all(action='SELECT');bpy.ops.object.delete(use_global=False)
bpy.ops.import_scene.gltf(filepath=src)
objects=[o for o in bpy.context.scene.objects if o.type=='MESH']
bpy.ops.object.select_all(action='DESELECT')
for o in objects: o.select_set(True)
bpy.context.view_layer.objects.active=objects[0]
bpy.ops.object.join()
obj=bpy.context.object
# Keep the real scan coordinates; join preserves world transforms.
bpy.ops.object.transform_apply(location=True,rotation=True,scale=True)
bpy.ops.object.mode_set(mode='EDIT');bpy.ops.mesh.select_all(action='SELECT');bpy.ops.mesh.remove_doubles(threshold=0.000015);bpy.ops.object.mode_set(mode='OBJECT')
n=len(obj.data.polygons);print('pre polygons',n,flush=True)
m=obj.modifiers.new('NPC mesh reduction','DECIMATE');m.ratio=min(1.,24000/n);bpy.ops.object.modifier_apply(modifier=m.name)
print('post polygons',len(obj.data.polygons),'vertices',len(obj.data.vertices),flush=True)
bpy.ops.export_scene.gltf(filepath=dst,export_format='GLB',use_selection=True,export_yup=True,export_texcoords=True,export_normals=True,export_tangents=False,export_materials='EXPORT',export_animations=False)
