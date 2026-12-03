import test from 'node:test';
import assert from 'node:assert/strict';
import { buildRows } from './rows.js';
test('filters unrelated teachers and inconsistent links; omits names and notes',()=>{
  const a={id:'r1',teacherUid:'T',studentId:'S',weekId:'W',skillId:'K',classId:'C',status:'mastered',recommendationText:'private name'};
  const rows=buildRows({schoolId:'school',teacherUid:'T',key:'test-only-key',
    assessments:[a,{...a,id:'r2',teacherUid:'other'},{...a,id:'r3',weekId:'wrong'}],
    weeks:new Map([['W',{teacherUid:'T',classId:'C',name:'week'}]]),
    skills:new Map([['K',{teacherUid:'T',classId:'C',weekId:'W',title:'skill'}]]),
    classes:new Map([['C',{name:'class'}]]),assignments:[{classId:'C',teacherUid:'T',subject:'English'}]});
  assert.equal(rows.length,1); assert.equal(rows[0][6],'متقنة'); assert.equal(rows[0][7],'');
  assert.notEqual(rows[0][4],'S'); assert.equal(rows[0][3],'English');
  assert.ok(!JSON.stringify(rows).includes('private name'));
});
