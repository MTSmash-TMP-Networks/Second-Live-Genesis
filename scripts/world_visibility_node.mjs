import {visibilityForest} from './world_visibility_math.mjs';
import {readFileSync} from 'node:fs';
visibilityForest(JSON.parse(readFileSync(process.argv[2],'utf8')));

import {advancedVisibility} from './world_visibility_advanced.mjs';
console.log('Advanced visibility checks',advancedVisibility());
