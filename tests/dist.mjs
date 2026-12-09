import {loadAll,memberWeek,squadMetrics,semOf} from '../server/analytics.js';
import {getSettings,q} from '../server/db.js';
import * as C from '../public/shared/calc.js';
const S=getSettings(),D=loadAll();const cur=C.weekStart(C.todayISO());
for(const u of D.users){const w=memberWeek(D,u,cur,S);console.log(u.name.padEnd(18),w?`citi ${w.citi.toFixed(1)} free ${w.free.toFixed(1)} meets ${w.meets}`:'sem dados', C.heavyDays(D.ag[u.id]?.acts||[]).length+' dias pesados');}
for(const sq of q.all('select * from squads')) for(const k of [0,1,2,3]){const m=squadMetrics(D,sq.id,C.addDays(cur,7*k),S);const s=semOf(m,S);console.log(sq.name,k,'sum',m.sum.toFixed(0),'meet',m.meetPct.toFixed(0),'top3',m.top3Share.toFixed(0),'drop',m.drop?.toFixed(0),s.status)}
