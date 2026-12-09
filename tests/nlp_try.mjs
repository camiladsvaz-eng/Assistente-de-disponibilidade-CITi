import {parseRoutine,parseScheduleText} from '../public/shared/nlp.js';
import {DAYS,fmtT} from '../public/shared/calc.js';
const show=r=>{console.log((r.activities||[]).map(a=>`${DAYS[a.day].slice(0,3)} ${fmtT(a.start)}-${fmtT(a.end)} ${a.title}`).join('\n'));console.log('Q',r.questions,'A',r.assumptions,'E',r.examWeeks,'I',r.incidents)};
let r=parseRoutine("Tenho aula segunda, quarta e sexta das oito ao meio-dia. Na terça e quinta tenho aula das duas às seis. Levo uma hora no deslocamento diário e quero reservar duas horas para estudar todos os dias.",{today:'2026-12-09'});
show(r);
let r2=parseRoutine("mude a aula de terça para 15h às 17h",{today:'2026-12-09',proposal:r.activities});show(r2);
let r3=parseRoutine("remova o estudo de sexta",{today:'2026-12-09',proposal:r2.activities});console.log(r3.reply,r3.activities.length);
show(parseRoutine("Na próxima semana vou ter prova na terça e na quinta e não vou conseguir trabalhar nesses dias.",{today:'2026-12-09'}));
console.log(parseScheduleText("Cálculo 1 - Seg e Qua 08:00-10:00 - Sala E123\nProgramação  terça 14h às 16h"));
