const ROOT='/api/v1';
export class ApiError extends Error { constructor(message,status=0,code='NETWORK_ERROR'){super(message);this.status=status;this.code=code;} }
export async function request(path,{method='GET',body,token,signal,fetcher=fetch}={}){
  if(typeof path!=='string'||!path.startsWith('/')||path.startsWith('//')||path.includes('\\')||path.split('?')[0].split('/').some(x=>x==='..'||x==='.'))throw new TypeError('Invalid API path');
  const headers={Accept:'application/json'};
  if(body!==undefined)headers['Content-Type']='application/json';
  if(token)headers.Authorization=`Bearer ${token}`;
  let response;
  try{response=await fetcher(ROOT+path,{method,headers,body:body===undefined?undefined:JSON.stringify(body),signal,credentials:'omit',cache:'no-store',redirect:'error'});}catch(e){if(e.name==='AbortError')throw e;throw new ApiError('Could not reach the marketplace. Check your connection and try again.');}
  if(response.status===204)return null;
  let data;try{data=await response.json();}catch{throw new ApiError('Unexpected server response.',response.status);}
  if(!response.ok)throw new ApiError(data?.error?.message||'Request could not be completed.',response.status,data?.error?.code||'REQUEST_FAILED');
  return data;
}
export const roleHome=roles=>roles?.includes('admin')?'/admin':roles?.includes('seller')?'/seller':'/account';
export const productPath=id=>`/products/${encodeURIComponent(id)}`;
export const imagePath=(id,image)=>`${ROOT}${productPath(id)}/images/${encodeURIComponent(image)}`;
export function catalogueQuery({q='',categoryId='',sort='newest',offset=0,available=false}={}){const p=new URLSearchParams({sort,limit:'20',offset:String(offset)});if(q.trim())p.set('q',q.trim());if(categoryId)p.set('categoryId',categoryId);if(available)p.set('available','true');return '/products?'+p.toString();}
export function money(value){if(value===null||value===undefined||value===''||!Number.isFinite(Number(value)))return 'Price unavailable';return 'MK '+new Intl.NumberFormat('en-MW',{minimumFractionDigits:2,maximumFractionDigits:2}).format(Number(value));}
