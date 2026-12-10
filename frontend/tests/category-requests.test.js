import test from 'node:test';import assert from 'node:assert/strict';import {categoryCreate} from '../src/admin.js';
test('administrator can omit slug for server generation',()=>{assert.deepEqual(categoryCreate(' Footwear ',undefined,''),{name:'Footwear',parentId:null});});
