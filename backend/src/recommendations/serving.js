import { createHash } from 'node:crypto';
import { fitContentModel, cosine, similarProducts } from './content-model.js';
import { AuthError, bad } from '../auth/security.js';
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LIMIT=2000;
const order=(a,b)=>a<b?-1:a>b?1:0;
const catalogueSQL=`SELECT p.id,p.category_id,c.name AS category_name,p.name,p.brand,p.description,p.business_name,p.min_price::text AS min_price,p.available_stock,p.created_at,(p.available_stock>0) AS in_stock,
 (SELECT i.id FROM marketplace.public_catalogue_images i WHERE i.product_id=p.id ORDER BY i.position LIMIT 1) AS image_id
 FROM marketplace.public_catalogue_products p JOIN marketplace.categories c ON c.id=p.category_id ORDER BY p.created_at DESC,p.id LIMIT $1`;
const projection=r=>({product_id:r.id,category_id:r.category_id,category_name:r.category_name,name:r.name,brand:r.brand,description:r.description,in_stock:r.in_stock});
const card=r=>({id:r.id,name:r.name,business_name:r.business_name,min_price:r.min_price,available_stock:r.available_stock,image_id:r.image_id});
export function rankBuyer(rows,model,interests,limit=8){
 const byId=new Map(model.products.map(p=>[p.product_id,p]));
 const categoryScores=new Map(), viewed=new Map();
 if(interests?.enabled===true && Array.isArray(interests.events)){
  for(const event of interests.events.slice(0,200)){
   if(event.event_type==='view' && byId.has(event.product_id)) viewed.set(event.product_id,(viewed.get(event.product_id)??0)+1);
   if(event.event_type==='search' && event.category_id) categoryScores.set(event.category_id,(categoryScores.get(event.category_id)??0)+1);
  }
 }
 const eligible=rows.filter(r=>r.in_stock && !viewed.has(r.id));
 const fallback=()=>({method:'recent',items:eligible.slice(0,limit).map(card)});
 if(!viewed.size&&!categoryScores.size) return fallback();
 const profile=new Map();
 for(const [id,n] of viewed){
  for(const [index,value] of byId.get(id).vector) profile.set(index,(profile.get(index)??0)+Math.log1p(n)*value);
 }
 const norm=Math.sqrt([...profile.values()].reduce((s,x)=>s+x*x,0));
 const vector=norm?[...profile].sort((a,b)=>a[0]-b[0]).map(([i,v])=>[i,v/norm]):[];
 const maxCategory=Math.max(1,...categoryScores.values());
 const weights=norm?(categoryScores.size?[0.8,0.2]:[1,0]):[0,1];
 const ranked=eligible.map(r=>({r,score:weights[0]*(norm?cosine(vector,byId.get(r.id).vector):0)+weights[1]*((categoryScores.get(r.category_id)??0)/maxCategory)})).filter(x=>x.score>0).sort((a,b)=>b.score-a.score||order(a.r.id,b.r.id));
 if(!ranked.length) return fallback();
 return {method:'content',items:ranked.slice(0,limit).map(x=>card(x.r))};
}
export function createRecommendationService(pool){
 let cached;
 async function catalogue(){
  const {rows}=await pool.query(catalogueSQL,[LIMIT+1]);
  // Never silently use a truncated training catalogue.
  if(rows.length>LIMIT) throw new AuthError(503,'RECOMMENDATIONS_UNAVAILABLE','Recommendation catalogue limit reached');
  const features=rows.map(projection).sort((a,b)=>order(a.product_id,b.product_id));
  const key=createHash('sha256').update(JSON.stringify(features)).digest('hex');
  if(cached?.key!==key) cached={key,model:fitContentModel(features)};
  return {rows,model:cached.model};
 }
 return {
  async related(productId){
   if(typeof productId!=='string'||!UUID.test(productId)) throw bad('Invalid product identifier');
   const {rows,model}=await catalogue();
   const id=productId.toLowerCase();
   if(!model.products.some(p=>p.product_id===id)) throw new AuthError(404,'PRODUCT_NOT_FOUND','Product unavailable');
   const byId=new Map(rows.map(r=>[r.id,r]));
   return {method:'similar',items:similarProducts(model,id,8).map(p=>card(byId.get(p.product_id)))};
  },
  async personal(auth){
   if(!auth?.user?.roles?.includes('buyer')) throw new AuthError(403,'FORBIDDEN','Buyer access required');
   const {rows,model}=await catalogue();
   const {rows:[r]}=await pool.query('SELECT marketplace.recommendation_test_interests($1) AS result',[auth.user.id]);
   return rankBuyer(rows,model,r?.result);
  }
 };
}
