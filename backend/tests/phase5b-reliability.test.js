import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { createApp } from "../src/app.js";
import { createRecommendationService } from "../src/recommendations/serving.js";
const id = n => "00000000-0000-4000-8000-" + String(n).padStart(12,"0");
const rows = [1,2,3].map((n) => ({
  id:id(n), category_id:id(100), category_name:"Footwear", name:"Walking shoes " + n,
  brand:"Fixture", description:"Comfort walking shoes", in_stock:n!==3,
  available_stock:n===3?0:3, min_price:"1000.00", business_name:"Fixture seller", image_id:null
}));
const auth = {user:{id:id(999),roles:["buyer"]}};
const view = {event_type:"view",product_id:id(1),occurred_at:"2026-01-01T00:00:00Z"};
function service({enabled=true,events=[view],popular=[],failPopular=false,load=async()=>{throw new Error("corrupt artifact")},register=id(800)}={}) {
  const queries=[];
  let loads=0;
  const s=createRecommendationService({async query(sql,args) {
    queries.push(sql);
    if(sql.includes("recommendation_test_interests"))return {rows:[{result:{enabled,events}}]};
    if(sql.includes("recommendation_popular")) {
      if(failPopular)throw new Error("aggregate unavailable");
      return {rows:[{ids:popular}]};
    }
    if(sql.includes("register_test_recommendation"))return {rows:[{run_id:register}]};
    return {rows};
  }},{loadCollaborative:async()=>{loads++;return load()}});
  return {s,queries,loads:()=>loads};
}
test("cold buyer receives recent in-stock products when popularity unavailable",async()=>{
  const {s,loads,queries}=service({events:[],failPopular:true});
  const r=await s.personal(auth);
  assert.equal(r.method,"recent");
  assert.deepEqual(r.items.map(p=>p.id),[id(1),id(2)]);
  assert.equal(r.runId,undefined); assert.equal(loads(),0);
  assert.ok(!queries.some(q=>q.includes("register_test_recommendation")));
});
test("cold-start popularity removes duplicates, missing and unavailable items",async()=>{
  const {s,loads}=service({events:[],popular:[id(3),id(2),id(2),id(123)]});
  const r=await s.personal(auth);
  assert.equal(r.method,"popularity");
  assert.deepEqual(r.items.map(p=>p.id),[id(2)]);
  assert.equal(r.runId,undefined); assert.equal(loads(),0);
});
test("corrupt ALS artifact preserves content-based ranking",async()=>{
  const {s,loads}=service();
  const r=await s.personal(auth);
  assert.equal(r.method,"content");assert.equal(r.runId,id(800));
  assert.deepEqual(r.items.map(p=>p.id),[id(2)]);assert.equal(loads(),1);
});
test("withdrawn consent ignores stale activity and never loads collaborative model",async()=>{
  const {s,loads,queries}=service({enabled:false});
  const r=await s.personal(auth);
  assert.equal(r.method,"recent");assert.equal(r.runId,undefined);assert.equal(loads(),0);
  assert.ok(!queries.some(q=>q.includes("register_test_recommendation")));
});
test("consent lost at run registration returns anonymous fallback",async()=>{
  const {s}=service({register:null});
  const r=await s.personal(auth);
  assert.equal(r.method,"recent");assert.equal(r.runId,undefined);
});
test("health recovery and public error envelopes do not expose internal connection details",async()=>{
  let healthy=false;
  const server=createApp({origins:["http://localhost:5173"],checkDatabase:async()=>{
    if(!healthy)throw new Error("PRIVATE_CONNECTION_DETAILS");
  }}).listen(0,"127.0.0.1");
  await once(server,"listening");
  const base="http://127.0.0.1:"+server.address().port+"/api/v1";
  try {
    for(const [path,status] of [["/health/live",200],["/health/ready",503],["/missing",404]]) {
      const r=await fetch(base+path);
      assert.equal(r.status,status);
      assert.match(r.headers.get("cache-control"),/no-store/);
      assert.ok(r.headers.get("x-request-id"));
      assert.ok(!(await r.text()).includes("PRIVATE_CONNECTION_DETAILS"));
    }
    healthy=true;
    assert.equal((await fetch(base+"/health/ready")).status,200);
    const r=await fetch(base+"/missing",{method:"POST",headers:{"Content-Type":"application/json"},body:"{"});
    assert.equal(r.status,400);
    assert.equal((await r.json()).error.message,"Invalid JSON");
  } finally { await new Promise(resolve=>server.close(resolve)); }
});
