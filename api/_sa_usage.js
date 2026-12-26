'use strict';
// Read-only, scalar summaries of cloud POS snapshots. Never export customer,
// product, or receipt rows and never impose a limit on a tenant.
const PERIODS=new Set(['today','7d','30d','month','all']);
function periodRange(value,now=new Date()){
  const period=PERIODS.has(value)?value:'month';
  const day=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Colombo',year:'numeric',month:'2-digit',day:'2-digit'}).format(now);
  const to=day;
  const date=new Date(day+'T00:00:00Z');
  if(period==='7d')date.setUTCDate(date.getUTCDate()-6);
  if(period==='30d')date.setUTCDate(date.getUTCDate()-29);
  const from=period==='all'?null:period==='month'?day.slice(0,7)+'-01':date.toISOString().slice(0,10);
  return {period,from,to,timezone:'Asia/Colombo'};
}
function summaryExpr(path,amountField,range,sales){
  const conditions=sales?[{$eq:['$$this.status','done']}]:[];
  if(range.from)conditions.push({$gte:['$$this.day',range.from]},{$lte:['$$this.day',range.to]},{$eq:[{$type:'$$this.day'},'string']});
  const include=conditions.length?{$and:conditions}:true;
  return {$reduce:{
    input:{$cond:[{$isArray:path},path,[]]},
    initialValue:{count:0,amount:0,missingAmounts:0},
    in:{$cond:[include,{$let:{vars:{amount:{$convert:{input:'$$this.'+amountField,to:'double',onError:null,onNull:null}}},in:{
      count:{$add:['$$value.count',1]},
      amount:{$add:['$$value.amount',{$ifNull:['$$amount',0]}]},
      missingAmounts:{$add:['$$value.missingAmounts',{$cond:[{$eq:['$$amount',null]},1,0]}]}
    }}},'$$value']}
  }};
}
function usagePipeline(ids,range){
  return [
    {$match:{_id:{$in:ids}}},
    {$project:{bytes:{$bsonSize:'$data'},revision:1,updatedAt:1,currency:{$ifNull:['$data.settings.currency','LKR']},
      sales:summaryExpr('$data.sales','total',range,true),returns:summaryExpr('$data.returns','refund',range,false)}}
  ];
}
const n=v=>Number.isFinite(Number(v))?Number(v):0;
const money=v=>Math.round(n(v)*100)/100;
function currencyOf(v){
  const s=String(v||'LKR').trim().slice(0,12);
  return /^(?:rs\.?|lkr|රු\.?)$/i.test(s)?'LKR':s.toUpperCase()||'LKR';
}
function normalize(row){
  const salesCount=n(row.sales?.count),returnCount=n(row.returns?.count),salesAmount=money(row.sales?.amount),refundAmount=money(row.returns?.amount);
  return {available:true,dataBytes:n(row.bytes),revision:n(row.revision),lastSyncAt:row.updatedAt||null,currency:currencyOf(row.currency),
    salesCount,returnCount,salesAmount,refundAmount,netAmount:money(salesAmount-refundAmount),missingAmounts:n(row.sales?.missingAmounts)+n(row.returns?.missingAmounts)};
}
async function usageStats(database,ids,range){
  const out=new Map();
  if(!ids.length)return out;
  const rows=await database.collection('pos_state').aggregate(usagePipeline(ids,range),{maxTimeMS:12000}).toArray();
  for(const row of rows)out.set(row._id,normalize(row));
  return out;
}
function totalsFor(rows){
  const currencies=new Map();let salesCount=0,returnCount=0,storageBytes=0,missingAmounts=0,unavailable=0;
  for(const row of rows){
    const u=row.usage;if(!u?.available){unavailable++;continue;}
    salesCount+=u.salesCount;returnCount+=u.returnCount;storageBytes+=u.dataBytes;missingAmounts+=u.missingAmounts;
    const c=currencies.get(u.currency)||{currency:u.currency,salesAmount:0,refundAmount:0,netAmount:0};
    c.salesAmount=money(c.salesAmount+u.salesAmount);c.refundAmount=money(c.refundAmount+u.refundAmount);c.netAmount=money(c.salesAmount-c.refundAmount);currencies.set(u.currency,c);
  }
  return {salesCount,returnCount,storageBytes,missingAmounts,unavailable,currencies:[...currencies.values()].sort((a,b)=>a.currency.localeCompare(b.currency))};
}
async function overview(database,period){
  const range=periodRange(period);
  const tenants=await database.collection('tenants').find({status:{$nin:['deleted','cancelled']}},{projection:{_id:1,name:1,slug:1,status:1}}).toArray();
  const stats=await usageStats(database,tenants.map(t=>t._id),range);
  const rows=tenants.map(t=>({id:t._id,name:t.name,slug:t.slug,status:t.status,usage:stats.get(t._id)||{available:false}}));
  const ranking=rows.filter(t=>t.usage.available).sort((a,b)=>b.usage.salesCount-a.usage.salesCount||b.usage.dataBytes-a.usage.dataBytes||a.name.localeCompare(b.name)).slice(0,12);
  const storageRanking=rows.filter(t=>t.usage.available).sort((a,b)=>b.usage.dataBytes-a.usage.dataBytes||b.usage.salesCount-a.usage.salesCount||a.name.localeCompare(b.name)).slice(0,12);
  return {range,totals:totalsFor(rows),tenantCount:rows.length,ranking,storageRanking};
}
module.exports={periodRange,usagePipeline,usageStats,normalize,totalsFor,overview};
