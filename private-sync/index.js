import { initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { defineBoolean, defineString, defineJsonSecret } from 'firebase-functions/params';
import { logger } from 'firebase-functions';
import { GoogleAuth, Impersonated } from 'google-auth-library';
import { HEADERS, buildRows } from './rows.js';

initializeApp();
const enabled = defineBoolean('MUNJAZI_SYNC_ENABLED', {default:false});
const runtimeAccount = defineString('MUNJAZI_SYNC_RUNTIME_ACCOUNT');
const writerAccount = defineString('MUNJAZI_SYNC_WRITER_ACCOUNT');
const config = defineJsonSecret('MUNJAZI_PRIVATE_SYNC_CONFIG');
const db = getFirestore();
const read = async (query) => (await query.get()).docs.map(d => ({...d.data(), id:d.id}));
const map = (rows) => new Map(rows.map(r => [r.id,r]));
const MAX_ROWS = 15000;

export const syncPrivateSheet = onSchedule({
  schedule:'every 15 minutes', timeZone:'Asia/Riyadh',
  serviceAccount:runtimeAccount, secrets:[config], maxInstances:1, concurrency:1,
  timeoutSeconds:120, retryCount:0
}, async () => {
  if (!enabled.value()) return;
  try {
    const {schoolId, teacherUid, spreadsheetId, hmacKey} = config.value();
    if (![schoolId,teacherUid,spreadsheetId,hmacKey].every(x=>typeof x==='string' && x.length>0) ||
        schoolId.includes('/') || teacherUid.includes('/') || !/^[a-zA-Z0-9_-]+$/.test(spreadsheetId) ||
        hmacKey.length < 32) throw new Error('Invalid configuration');
    const profile = (await db.collection('users').doc(teacherUid).get()).data();
    if (!profile || profile.role !== 'teacher' || profile.schoolId !== schoolId || profile.active === false)
      throw new Error('Teacher scope mismatch');
    const school = db.collection('schools').doc(schoolId);
    const own = name => school.collection(name).where('teacherUid','==',teacherUid);
    const [assessments,weeks,skills,assignments] = await Promise.all([
      read(own('assessments').limit(MAX_ROWS+1)),read(own('weeks')),read(own('skills')),read(own('classTeacherAssignments'))
    ]);
    if (assessments.length > MAX_ROWS) throw new Error('Row limit');
    const classIds = [...new Set(weeks.map(w=>w.classId).filter(Boolean))];
    const classes = classIds.length ? (await db.getAll(...classIds.map(id=>school.collection('classes').doc(id))))
      .filter(d=>d.exists).map(d=>({...d.data(),id:d.id})) : [];
    const rows = buildRows({schoolId,teacherUid,key:hmacKey,assessments,weeks:map(weeks),skills:map(skills),classes:map(classes),assignments});
    // Fail closed on a missing source rather than erase a previous export.
    if (!rows.length) { logger.info('Private sync skipped: no eligible records'); return; }

    // Runtime identity reads Firestore; a separate, file-shared identity writes Sheets.
    const sourceClient = await new GoogleAuth({scopes:['https://www.googleapis.com/auth/cloud-platform']}).getClient();
    const sheets = new Impersonated({sourceClient,targetPrincipal:writerAccount.value(),
      targetScopes:['https://www.googleapis.com/auth/spreadsheets'],lifetime:900});
    const base = 'https://sheets.googleapis.com/v4/spreadsheets/' + encodeURIComponent(spreadsheetId);
    const {data:meta} = await sheets.request({url:base,params:{fields:'sheets(properties(sheetId,title,gridProperties(rowCount,columnCount)) )'.replace(/ /g,'')}});
    const tab = meta.sheets?.find(s=>s.properties.title==='سجل الرصد')?.properties;
    if (!tab || tab.sheetId!==0 || tab.gridProperties.columnCount<9) throw new Error('Unexpected target tab');
    const {data:header} = await sheets.request({url:base+'/values/'+encodeURIComponent("'سجل الرصد'!A1:I1")});
    if (JSON.stringify(header.values?.[0])!==JSON.stringify(HEADERS)) throw new Error('Unexpected target headers');
    const rowCount = Math.max(tab.gridProperties.rowCount,rows.length+1);
    const requests = [];
    if (rowCount>tab.gridProperties.rowCount) requests.push({updateSheetProperties:{properties:{sheetId:0,gridProperties:{rowCount}},fields:'gridProperties.rowCount'}});
    requests.push({updateCells:{range:{sheetId:0,startRowIndex:1,endRowIndex:rowCount,startColumnIndex:0,endColumnIndex:9},
      rows:rows.map(row=>({values:row.map(value=>({userEnteredValue:{stringValue:value}}))})),fields:'userEnteredValue'}});
    const data = {requests};
    if (Buffer.byteLength(JSON.stringify(data)) > 1800000) throw new Error('Payload limit');
    await sheets.request({url:base+':batchUpdate',method:'POST',data});
    logger.info('Private sync completed',{rowCount:rows.length});
  } catch {
    // Do not log student data, IDs, secrets, or Google request bodies.
    logger.error('Private sync failed; inspect configuration and service permissions.');
    throw new Error('Private sync failed');
  }
});
