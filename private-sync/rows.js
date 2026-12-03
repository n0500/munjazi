import { createHmac } from 'node:crypto';

export const HEADERS = ['معرف السجل','الأسبوع','الفصل','المادة','رمز الطالبة','المهارة','التقييم','الملاحظة','آخر تحديث'];
const STATUS = {mastered:'متقنة',needsSupport:'تحتاج دعم',notMastered:'غير متقنة',absent:'غائبة'};
const code = (key, type, id) => createHmac('sha256', key).update(type + ':' + id).digest('hex').slice(0, 24);
export function buildRows({ schoolId, teacherUid, key, assessments, weeks, skills, classes, assignments }) {
  const rows = [];
  for (const { id, ...a } of assessments) {
    if (a.teacherUid !== teacherUid || !a.studentId || !Object.hasOwn(STATUS, a.status)) continue;
    const w = weeks.get(a.weekId), s = skills.get(a.skillId);
    if (!w || !s || w.teacherUid !== teacherUid || s.teacherUid !== teacherUid ||
        s.weekId !== a.weekId || s.classId !== a.classId || w.classId !== a.classId) continue;
    const className = classes.get(a.classId)?.name;
    if (!className) continue;
    const subjects = [...new Set(assignments.filter(x => x.teacherUid === teacherUid && x.classId === a.classId).map(x => x.subject).filter(Boolean))];
    rows.push([
      code(key, 'record', schoolId + ':' + id), String(w.name || ''), String(className),
      subjects.length === 1 ? String(subjects[0]) : '', code(key, 'student', schoolId + ':' + a.studentId),
      String(s.title || ''), STATUS[a.status], '', a.updatedAt?.toDate?.()?.toISOString() || ''
    ]);
  }
  return rows.sort((a,b) => a[0].localeCompare(b[0]));
}
