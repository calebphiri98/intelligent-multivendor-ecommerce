import { requireAuth,requireRole } from '../auth/routes.js';
export function registerRecommendationRoutes(app,auth,service){
 app.get('/api/v1/products/:id/similar',async(req,res)=>res.json(await service.related(req.params.id)));
 if(auth) app.get('/api/v1/buyer/recommendations',requireAuth(auth),requireRole('buyer'),async(req,res)=>res.json(await service.personal(req.auth)));
}
