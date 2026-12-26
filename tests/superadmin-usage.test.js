'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const U=require('../api/_sa_usage');
const T=require('../api/_sa_tenants');
test('Sri Lanka periods respect local midnight and bounded supported modes',()=>{
  const now=new Date('2026-12-31T20:00:00Z');
  assert.deepEqual(U.periodRange('today',now),{period:'today',from:'2027-01-01',to:'2027-01-01',timezone:'Asia/Colombo'});
  assert.equal(U.periodRange('7d',now).from,'2026-12-26');
  assert.equal(U.periodRange('month',now).from,'2027-01-01');
  assert.equal(U.periodRange('all',now).from,null);
  assert.equal(U.periodRange('malicious',now).period,'month');
});
test('scalar normalization and totals preserve returns, incomplete amounts and distinct currencies',()=>{
  const a=U.normalize({bytes:1024,currency:'Rs.',sales:{count:2,amount:2000,missingAmounts:1},returns:{count:1,amount:250}});
  const b=U.normalize({bytes:512,currency:'USD',sales:{count:1,amount:80},returns:{count:0,amount:0}});
  const t=U.totalsFor([{usage:a},{usage:b},{usage:{available:false}}]);
  assert.equal(a.netAmount,1750);assert.equal(a.currency,'LKR');assert.equal(t.salesCount,3);assert.equal(t.returnCount,1);
  assert.equal(t.storageBytes,1536);assert.equal(t.unavailable,1);assert.equal(t.missingAmounts,1);
  assert.deepEqual(t.currencies,[{currency:'LKR',salesAmount:2000,refundAmount:250,netAmount:1750},{currency:'USD',salesAmount:80,refundAmount:0,netAmount:80}]);
});
test('usage query returns only scalar summaries, never raw bills; empty shop list avoids database',async()=>{
  const range=U.periodRange('month',new Date('2026-12-24T00:00:00Z'));
  const pipeline=U.usagePipeline(['sample-a'],range);
  assert.deepEqual(pipeline[0],{$match:{_id:{$in:['sample-a']}}});
  assert.deepEqual(Object.keys(pipeline[1].$project).sort(),['bytes','currency','returns','revision','sales','updatedAt']);
  assert.equal(pipeline[1].$project.sales.$reduce.in.$cond[0].$and[0].$eq[1],'done');
  assert.equal((await U.usageStats({collection(){throw Error('unexpected');}},[],range)).size,0);
});
test('same root authorization remains required in the Super Admin API and picker is lightweight',async()=>{
  const fs=require('node:fs'),src=fs.readFileSync(require.resolve('../api/superadmin'),'utf8');
  assert.match(src,/if\(admin\.role!==\x27root\x27\)throw fail\(\x27Access denied\x27,403/);
  assert.equal((src.match(/admin\.role===\x27root\x27&&u\.searchParams\.get\(\x27usage\x27\)===\x271\x27/g)||[]).length,2);
  const db={collection(name){assert.equal(name,'tenants');return {
    find(filter,opts){assert.deepEqual(opts.projection,{_id:1,name:1,slug:1,status:1});return {sort(){return this},skip(){return this},limit(){return this},async toArray(){return [{_id:'a',name:'Synthetic'}]}}},
    async countDocuments(){return 1}
  }}};
  assert.deepEqual((await T.list(db,{picker:'1'})).items,[{_id:'a',name:'Synthetic'}]);
});
test('real Mongo aggregation on explicitly isolated localhost fixture', {skip:!process.env.SA_TEST_MONGO_URI}, async()=>{
  const uri=process.env.SA_TEST_MONGO_URI;
  assert.match(uri,/^mongodb:\/\/127\.0\.0\.1:\d+\/?$/,'Only an isolated localhost process is allowed');
  const {MongoClient}=require('mongodb'),client=new MongoClient(uri);
  await client.connect();
  const db=client.db('sa_usage_fixture_'+process.pid);
  try{
    await db.collection('tenants').insertMany([{_id:'a',name:'Synthetic A',status:'active',slug:'a'},{_id:'b',name:'Synthetic B',status:'active',slug:'b'},{_id:'c',name:'No snapshot',status:'trial',slug:'c'},{_id:'x',name:'Deleted',status:'deleted',slug:'x'}]);
    await db.collection('pos_state').insertMany([
      {_id:'a',revision:4,updatedAt:new Date(),data:{settings:{currency:'Rs.'},sales:[{status:'done',day:'2026-12-02',total:1250.25},{status:'done',day:'2026-12-10',total:500},{status:'void',day:'2026-12-10',total:99999},{status:'done',day:'2026-11-10',total:300},{status:'done',day:'2026-12-11'}],returns:[{day:'2026-12-10',refund:250},{day:'2026-11-20',refund:99}],customers:[{name:'DO NOT EXPORT'}]}},
      {_id:'b',revision:1,data:{settings:{currency:'USD'},sales:[{status:'done',day:'2026-12-05',total:'12.50'}],returns:[]}},
      {_id:'x',data:{sales:[{status:'done',day:'2026-12-04',total:100000}]}}
    ]);
    const range=U.periodRange('month',new Date('2026-12-24T00:00:00Z'));
    const before=await db.collection('pos_state').find({}).sort({_id:1}).toArray();
    const rows=await U.usageStats(db,['a','b','c'],range);
    const a=rows.get('a'),b=rows.get('b');
    assert.equal(a.salesCount,3);assert.equal(a.salesAmount,1750.25);assert.equal(a.returnCount,1);assert.equal(a.refundAmount,250);assert.equal(a.netAmount,1500.25);assert.equal(a.missingAmounts,1);assert.ok(a.dataBytes>0);assert.equal(a.revision,4);
    assert.equal(b.salesAmount,12.5);assert.equal(b.currency,'USD');assert.equal(rows.has('c'),false);assert.equal(JSON.stringify([...rows]).includes('DO NOT EXPORT'),false);
    const all=await U.usageStats(db,['a'],U.periodRange('all',new Date('2026-12-24T00:00:00Z')));
    assert.equal(all.get('a').salesAmount,2050.25);assert.equal(all.get('a').refundAmount,349);
    const overview=await U.overview(db,'all');
    assert.equal(overview.tenantCount,3);assert.equal(overview.totals.unavailable,1);assert.equal(overview.ranking[0].id,'a');
    const list=await T.list(db,{period:'all'},true);
    assert.equal(list.items.find(x=>x._id==='a').transactionUsage.salesCount,4);
    assert.equal(list.items.find(x=>x._id==='c').transactionUsage.available,false);
    const detail=await T.get(db,'a',true,'all');
    assert.equal(detail.transactionUsage.salesAmount,2050.25);
    assert.equal((await T.get(db,'a')).transactionUsage,undefined);
    // Compare grouped platform dashboard totals to independent original filters:
    // existing dashboard license refresh remains unchanged; sample shops have no expiries.
    await db.collection('users').insertMany([{tenantId:'a',active:true},{tenantId:'b',active:false}]);
    const dashboard=await T.dashboard(db);
    assert.equal(dashboard.tenantCount,3);
    assert.equal(dashboard.counts.active,2);
    assert.equal(dashboard.counts.trial,1);
    assert.equal(dashboard.counts.deleted,1);
    assert.equal(dashboard.totalUsers,2);
    assert.equal(dashboard.activeUsers,1);
    assert.equal(dashboard.expiringIn7Days,0);
    assert.equal(dashboard.expiringIn30Days,0);
    assert.deepEqual(await db.collection('pos_state').find({}).sort({_id:1}).toArray(),before);
  }finally{await db.dropDatabase();await client.close();}
});
test('actual Super Admin route denies non-root usage and does not request financial metrics for other roles',async()=>{
  const dbModule=require.resolve('../api/_db'),apiModule=require.resolve('../api/superadmin'),A=require('../api/_sa_auth');
  const oldDb=require.cache[dbModule],oldApi=require.cache[apiModule],oldAuth=A.authenticate,oldIP=A.ipAllowed,oldOverview=U.overview,oldList=T.list,oldGet=T.get;
  let role='readonly',seen=[];
  try{
    require.cache[dbModule]={id:dbModule,filename:dbModule,loaded:true,exports:{db:async()=>({}),describeDbError:()=>''}};
    delete require.cache[apiModule];
    A.ipAllowed=()=>true;
    A.authenticate=async()=>role?{admin:{role,id:'fixture'},session:{}}:null;
    U.overview=async()=>{seen.push('overview');return {totals:{salesCount:3}};};
    T.list=async(_db,_q,includeUsage)=>{seen.push(['list',includeUsage]);return {items:includeUsage?[{transactionUsage:{salesCount:3}}]:[]};};
    T.get=async(_db,_id,includeUsage)=>{seen.push(['detail',includeUsage]);return includeUsage?{transactionUsage:{salesCount:3}}:{tenant:{}};};
    const handler=require('../api/superadmin');
    async function call(route){
      const res={statusCode:0,setHeader(){},end(body){this.body=JSON.parse(body)}};
      await handler({method:'GET',url:'/api/superadmin?r='+route,headers:{}},res);return res;
    }
    assert.equal((await call('dashboard&view=usage')).statusCode,403);assert.equal(seen.length,0);
    assert.equal((await call('tenants.list&usage=1')).body.items.length,0);
    assert.equal((await call('tenants.get&id=fixture&usage=1')).body.transactionUsage,undefined);
    role=null;assert.equal((await call('dashboard&view=usage')).statusCode,401);
    role='root';assert.equal((await call('dashboard&view=usage')).body.totals.salesCount,3);
    assert.equal((await call('tenants.list&usage=1')).body.items[0].transactionUsage.salesCount,3);
    assert.equal((await call('tenants.get&id=fixture&usage=1')).body.transactionUsage.salesCount,3);
    assert.deepEqual(seen,[['list',false],['detail',false],'overview',['list',true],['detail',true]]);
  }finally{
    A.authenticate=oldAuth;A.ipAllowed=oldIP;U.overview=oldOverview;T.list=oldList;T.get=oldGet;
    if(oldDb)require.cache[dbModule]=oldDb;else delete require.cache[dbModule];
    if(oldApi)require.cache[apiModule]=oldApi;else delete require.cache[apiModule];
  }
});
