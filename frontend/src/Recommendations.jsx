import React,{useEffect,useRef,useState} from 'react';
import {Link} from 'react-router-dom';
import {useAuth} from './auth.jsx';
import {request,imagePath,money} from './api.js';
function Card({p}){
 const [failed,setFailed]=useState(false);
 return <Link className="product" to={`/product/${p.id}`}><div className="product-image">{p.image_id&&!failed?<img loading="lazy" decoding="async" alt={p.name} src={imagePath(p.id,p.image_id)} onError={()=>setFailed(true)}/>:<span>No image available</span>}</div><div className="product-copy"><span className="muted small">{p.business_name}</span><h3>{p.name}</h3><strong>{money(p.min_price)}</strong><span className="muted small">In stock</span></div></Link>;
}
export function Recommendations({productId}){
 const {user,authenticated}=useAuth();
 const buyerId=user?.roles?.includes('buyer')?user.id:null;
 const scope=productId?`product:${productId}`:buyerId?`buyer:${buyerId}`:null;
 const authRef=useRef(authenticated);authRef.current=authenticated;
 const [state,setState]=useState(null);
 useEffect(()=>{
  if(!scope) return;
  const controller=new AbortController();
  setState(null);
  const task=productId?request(`/products/${encodeURIComponent(productId)}/similar`,{signal:controller.signal}):authRef.current('/buyer/recommendations',{signal:controller.signal,expectedUserId:buyerId});
  task.then(data=>{if(!controller.signal.aborted)setState({scope,data});}).catch(()=>{});
  return ()=>controller.abort();
 },[scope,productId,buyerId]);
 // Scope check prevents rendering old buyer or product data during navigation.
 if(!scope||state?.scope!==scope||!Array.isArray(state.data?.items)||!state.data.items.length) return null;
 const {method,items}=state.data;
 // Home already has a recent-products section, so do not duplicate fallback items.
 if(method==='recent')return null;
 return <section className="section" aria-label={productId?'Similar products':'Recommended for you'}><div className="sectiontitle"><div><h2>{productId?'Similar products':'Recommended for you'}</h2><p className="muted small">{productId?'Related products from our marketplace.':'Based on your enabled shopping preferences.'}</p></div></div><div className="products">{items.map(p=><Card key={`${p.id}:${p.image_id??''}`} p={p}/>)}</div></section>;
}
