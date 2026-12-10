import {Router} from 'express';
import {requireAuth,requireRole} from '../auth/routes.js';
export function categoryRequestRouter(auth,service,admin=false){const r=Router();r.use(requireAuth(auth),requireRole(admin?'admin':'seller'));r.get('/',async(req,res)=>res.json(await service.list(req.auth,req.query,admin)));if(admin)r.post('/:id/decision',async(req,res)=>res.json({request:await service.decide(req.auth,req.params.id,req.body)}));else r.post('/',async(req,res)=>res.status(201).json({request:await service.open(req.auth,req.body)}));return r;}
