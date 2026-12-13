import { databaseIdentity } from '../recommendations/runtime.js';

function platformOrigin(raw, suffix) {
  const u = new URL(raw);
  if (u.protocol !== 'https:' || u.origin !== raw || !u.hostname.endsWith(suffix) || u.port || u.username || u.password) throw new Error('Expected exact platform HTTPS origin');
  return u.origin;
}

// Academic sandbox only. Never activate this profile for real commerce.
export function renderDemoConfig(env, config) {
  const flag = env.MARKETPLACE_RENDER_DEMO;
  if (flag !== undefined && !['YES','NO'].includes(flag)) throw new Error('Invalid Render demo opt-in');
  if (env.RENDER !== 'true' && flag !== 'YES') return null;
  if (env.RENDER !== 'true' || flag !== 'YES' || env.IS_PULL_REQUEST === 'true' || env.RENDER_SERVICE_TYPE !== 'web') throw new Error('Explicit Render web-service demo required');
  if (config.mode !== 'development' || config.host !== '0.0.0.0' || String(config.port) !== env.PORT || config.origins.length !== 1) throw new Error('Render sandbox runtime configuration required');
  platformOrigin(env.RENDER_EXTERNAL_URL, '.onrender.com');
  const origin = platformOrigin(config.origins[0], '.vercel.app');
  if (env.IMAGE_STORAGE_PROVIDER !== 'cloudinary' || env.PAYCHANGU_MODE !== 'test' || env.PAYCHANGU_ENABLE_LIVE !== 'NO' || env.MARKETPLACE_ENABLE_LIVE_AI !== 'NO') throw new Error('Render demo requires Cloudinary, test data and disabled payments');
  if (['MARKETPLACE_SERVE_STOREFRONT','MARKETPLACE_PRODUCTION_CANDIDATE','MARKETPLACE_REHEARSAL_CONTAINER','CLOUDINARY_ENABLE_PRODUCTION'].some(k => env[k] === 'YES')) throw new Error('Conflicting hosting profile');
  if (Object.keys(env).some(k => env[k] && ((k.startsWith('PAYCHANGU_') && !['PAYCHANGU_MODE','PAYCHANGU_ENABLE_LIVE'].includes(k)) || k.startsWith('SMTP_') || k.startsWith('BREVO_') || ['EMAIL_PROVIDER','EMAIL_FROM','EMAIL_FROM_NAME'].includes(k) || k.endsWith('OWNER_URL') || k.includes('READER_URL') || k === 'PASSWORD_RESET_URL'))) throw new Error('Unexpected provider, owner or worker credential');
  const identity = databaseIdentity(config.databaseUrl,'marketplace_api');
  if (env.MARKETPLACE_DEMO_DATABASE_ID !== identity) throw new Error('Isolated demonstration database identity mismatch');
  return { origin, identity };
}
