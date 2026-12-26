"""Furniture footprints in the empty, two-storey residential kits.

Room index, type, local centre X/Z, width, depth, height, face towards -Z.
Only the measured rooms determine the floor. Keep the vestibules and both
ends of the stair flights clear. Append new items to retain saved damage IDs.
"""

FURNISHINGS = {
    'house-a': (
        (0, 'toilet',   -2.89, -3.50,  .46, .56, .80, False),
        (1, 'basin',    -1.60, -3.52,  .86, .49, 1.07, False),
        (2, 'kitchen',    .50, -3.43, 1.98, .64, 1.09, False),
        (2, 'dining',    2.33, -2.38, 1.14, .78, .87, False),
        (2, 'chair',     2.33, -3.15,  .48, .48, .94, False),
        (2, 'chair',     2.33, -1.61,  .48, .48, .94, True),
        (3, 'plant',    -1.06, -1.90,  .36, .36, .98, False),
        (5, 'sofa',      1.46,  3.19, 2.15, .89, .91, True),
        (5, 'coffee',    1.46,  1.95, 1.19, .57, .51, True),
        (5, 'media',     2.04,  -.43, 1.58, .42, 1.22, False),
        (5, 'bookcase',  -.54,  3.45, 1.08, .39, 1.81, True),
        (6, 'bed',      -2.77, -2.80,  .82, 1.93, .88, False),
        (6, 'dresser',   -.68, -3.49,  .88, .49, .94, False),
        (7, 'bed',       2.14, -2.69, 1.56, 2.02, .88, False),
        (7, 'dresser',    .72, -3.49,  .88, .49, .94, False),
        (8, 'bookcase', -1.90,  3.45, 1.08, .39, 1.81, True),
        (8, 'plant',    -2.86,  3.37,  .42, .42, .98, False),
        (9, 'desk',      1.82,  3.33, 1.54, .67, 1.22, True),
        (9, 'chair',     1.82,  2.60,  .48, .48, .94, False),
        (9, 'bookcase',  -.08,  3.45, 1.08, .39, 1.81, True),
        (9, 'plant',     2.73,   .16,  .42, .42, .98, False),
    ),
    'house-b': (
        (0, 'kitchen',  -1.60, -3.36, 1.98, .64, 1.09, False),
        (0, 'sofa',     -1.55,  1.00, 2.05, .89, .91, True),
        (0, 'coffee',   -1.55,  -.22, 1.19, .57, .51, True),
        (0, 'media',    -1.55, -1.55, 1.58, .42, 1.22, False),
        (1, 'toilet',    2.29, -3.45,  .46, .54, .80, False),
        (3, 'basin',    -2.15,  3.36,  .86, .49, 1.07, True),
        (4, 'dresser',   -.40,  3.40, 1.35, .43, .94, True),
        (5, 'bed',      -2.28, -2.65,  .82, 1.93, .88, False),
        (5, 'dresser',  -1.25, -3.42,  .88, .49, .94, False),
        (6, 'bed',        .05, -2.65,  .92, 1.93, .88, False),
        (6, 'desk',      1.83, -3.32, 1.42, .67, 1.22, False),
        (6, 'chair',     1.95, -2.57,  .48, .48, .94, True),
        (7, 'desk',     -2.25,  -.83,  .88, .67, 1.22, False),
        (7, 'chair',    -2.25,  -.10,  .48, .48, .94, True),
        (7, 'plant',      .15,   .47,  .42, .42, .98, False),
        (8, 'bookcase',  1.49,  3.41, 1.08, .39, 1.81, True),
        (8, 'plant',     2.35,  3.31,  .42, .42, .98, False),
        (9, 'bed',      -1.84,  2.59, 1.56, 2.02, .88, True),
        (9, 'dresser',   -.24,  3.36,  .96, .49, .94, True),
    ),
}


def furnish_house(row, interior_box):
    rooms = row['fit'].get('rooms', [])
    items = []
    # Legacy homes used 512–524. Independent glass starts at 576.
    for index, (room, kind, x, z, width, depth, height, flip) in enumerate(
            FURNISHINGS.get(row.get('modelKey'), ()), 528):
        if room >= len(rooms):
            continue
        local = [[x-width/2, rooms[room]['floor'], z-depth/2], [width, height, depth]]
        items.append({'index': index, 'type': kind, 'theme': 'home', 'houseRoom': room,
                      'side': row['door']['side'], 'flip': flip, 'bounds': interior_box(row, local)})
    return items
