import test from 'node:test';
import assert from 'node:assert/strict';
import { databaseIdentity } from '../src/recommendations/runtime.js';
import { renderDemoConfig } from '../src/release/render-demo.js';
const databaseUrl='postgresql://marketplace_api:fake@ep-demo.neon.tech/neondb?sslmode=verify-full';
const identity=databaseIdentity(databaseUrl,'marketplace_api');
const config={mode:'development',host:'0.0.0.0',port:10000,origins:['https://market-demo.vercel.app'],databaseUrl};
const env={RENDER:'true',RENDER_SERVICE_TYPE:'web',RENDER_EXTERNAL_URL:'https://market-demo.onrender.com',MARKETPLACE_RENDER_DEMO:'YES',PORT:'10000',IMAGE_STORAGE_PROVIDER:'cloudinary',PAYCHANGU_MODE:'test',PAYCHANGU_ENABLE_LIVE:'NO',MARKETPLACE_ENABLE_LIVE_AI:'NO',MARKETPLACE_DEMO_DATABASE_ID:identity};
test('explicit Render demonstration accepts isolated restricted role',()=>{assert.deepEqual(renderDemoConfig(env,config),{origin:config.origins[0],identity});assert.equal(renderDemoConfig({},config),null);});
test('rejects unintended Render activation, previews and wrong runtime',()=>{for(const e of [{...env,MARKETPLACE_RENDER_DEMO:'NO'},{...env,RENDER:'false'},{...env,IS_PULL_REQUEST:'true'},{...env,RENDER_SERVICE_TYPE:'worker'},{...env,PORT:'5000'}])assert.throws(()=>renderDemoConfig(e,config));assert.throws(()=>renderDemoConfig(env,{...config,mode:'production'}));assert.throws(()=>renderDemoConfig(env,{...config,host:'127.0.0.1'}));});
test('rejects unsafe platform origins and mismatched database',()=>{for(const origin of ['http://market-demo.vercel.app','https://badvercel.app','https://market-demo.vercel.app/path','https://market-demo.vercel.app:1234'])assert.throws(()=>renderDemoConfig(env,{...config,origins:[origin]}));assert.throws(()=>renderDemoConfig({...env,MARKETPLACE_DEMO_DATABASE_ID:'wrong'},config));assert.throws(()=>renderDemoConfig(env,{...config,databaseUrl:databaseUrl.replace('marketplace_api','owner')}));assert.throws(()=>renderDemoConfig({...env,RENDER_EXTERNAL_URL:'https://example.org'},config));});
test('rejects payment, live AI, SMTP, owner and worker credentials',()=>{for(const e of [{...env,PAYCHANGU_SECRET_KEY:'secret'},{...env,PAYCHANGU_ENABLE_LIVE:'YES'},{...env,MARKETPLACE_ENABLE_LIVE_AI:'YES'},{...env,SMTP_PASSWORD:'secret'},{...env,STAGING_OWNER_URL:'secret'},{...env,MARKETPLACE_LIVE_READER_URL:'secret'},{...env,MARKETPLACE_PRODUCTION_CANDIDATE:'YES'}])assert.throws(()=>renderDemoConfig(e,config));});

test('academic demo rejects Brevo credentials and provider configuration',()=>{ for(const extra of [{BREVO_API_KEY:'fake'},{EMAIL_PROVIDER:'brevo'},{EMAIL_FROM:'sender@example.org'}]) assert.throws(()=>renderDemoConfig({...env,...extra},config)); });
